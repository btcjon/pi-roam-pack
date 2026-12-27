/**
 * CAPI, Genr8ive's gateway to several companies' models behind one key and OpenAI's API. Images only, each call answers the picture itself.
 *  - Gemini models answer at /chat/completions (`modalities`, `image_config`), the picture as a data URL in `message.images`. Nano Banana 3
 *    refuses /images/generations; Gemini 3.1 Flash Image takes it too, but only the chat door keeps the exact ratio.
 *  - GPT Image and Grok Imagine answer at /images/generations and, with pictures to work from, /images/edits as JSON.
 *    The gateway leaves GPT Image's `size` unheeded (a portrait came back as a landscape), so the format is said in the prompt as well.
 * A model whose door the gateway closes ("this model is not for this endpoint") is asked once more at the other one.
 * Checked against the gateway on 2026-12-24.
 */
import { FLAGSHIPS } from '../../flagships.ts'
import { sniffMediaType } from '../assets/blobs.ts'
import { AdapterError, type ActualCost, type AdapterContext, type ModelDescriptor, type OperationRequest, type ParamSpec, type ParamValue, type ProducedFile, type ProviderAdapter, type SubmitResult, type ValidationIssue } from '../contracts.ts'
import { asArray, asNumber, asRecord, asString, jsonRequest, toDataUrl } from './http.ts'

export const CAPI_BASE = 'https://llm-proxy.genr8ive.ai/v1'
/** The pictures of one request travel in its body. */
const INLINE_LIMIT = 18 * 1024 * 1024
/** One US dollar in the ticks xAI counts in. */
const TICKS = 10_000_000_000

type Door = 'chat' | 'images'
type Params = Readonly<Record<string, ParamValue>>
interface Family { doors: readonly [Door, Door]; tier: 'quality' | 'value'; refs: number; params: readonly ParamSpec[]; /** The body's fields for these params at the images door. */ fields(params: Params, sources: number): Record<string, unknown>; /** What is added to the prompt for these params. */ words?(params: Params): string }

const choice = (key: string, label: string, values: readonly string[], dflt = values[0]!): ParamSpec => ({ key, label, type: 'enum', values, default: dflt })
const count: ParamSpec = { key: 'n', label: 'Images', type: 'integer', min: 1, max: 4, default: 1 }
const said = (params: Params, key: string): string | undefined => { const v = params[key]; return typeof v === 'string' && v !== '' && v !== 'auto' ? v : undefined }
const field = (name: string, value: string | undefined): Record<string, string> => (value === undefined ? {} : { [name]: value })

const GPT_SIZES: Readonly<Record<string, string>> = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536', '16:9': '2048x1152', '9:16': '1152x2048' }

const gemini = (tier: Family['tier']): Family => ({
  doors: ['chat', 'images'], tier, refs: 14,
  params: [choice('aspect_ratio', 'Aspect ratio', ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9']), choice('image_size', 'Resolution', ['1K', '2K', '4K']), count],
  fields: p => ({ ...field('aspect_ratio', said(p, 'aspect_ratio')), ...field('image_size', said(p, 'image_size')) }),
})
const gpt: Family = {
  doors: ['images', 'chat'], tier: 'quality', refs: 5,
  params: [choice('aspect_ratio', 'Aspect ratio', ['auto', ...Object.keys(GPT_SIZES)]), choice('quality', 'Quality', ['auto', 'low', 'medium', 'high']), count],
  fields: p => ({ ...field('size', GPT_SIZES[said(p, 'aspect_ratio') ?? '']), ...field('quality', said(p, 'quality')) }),
  words: p => {
    const ratio = said(p, 'aspect_ratio')
    if (ratio === undefined) return ''
    const [w = 1, h = 1] = ratio.split(':').map(Number)
    return `\n\nPicture format: ${ratio}, ${w === h ? 'square' : w > h ? 'landscape' : 'portrait'}.`
  },
}
const grok: Family = {
  doors: ['images', 'chat'], tier: 'quality', refs: 5,
  params: [choice('aspect_ratio', 'Aspect ratio', ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '2:1', '1:2']), choice('resolution', 'Resolution', ['1k', '1.5k', '2k']), choice('quality', 'Quality', ['low', 'medium'], 'medium'), count],
  // One source keeps its own shape: xAI refuses a ratio beside it.
  fields: (p, sources) => ({ response_format: 'b64_json', ...(sources === 1 ? {} : field('aspect_ratio', said(p, 'aspect_ratio'))), ...field('resolution', said(p, 'resolution')), ...field('quality', said(p, 'quality')) }),
}
const FAMILIES: Readonly<Record<string, Family>> = {
  'gemini-nano-banana-3': gemini('quality'), 'gemini-3.1-flash-image': gemini('value'), 'gpt-image-2.6': gpt, 'grok-imagine-image-2.0': grok,
}

export const CAPI_MODELS: readonly ModelDescriptor[] = FLAGSHIPS.map(({ remoteId, label }): ModelDescriptor => {
  const { tier, refs, params } = FAMILIES[remoteId]!
  return { id: `capi:${remoteId}`, provider: 'capi', remoteId, label, tier, params, capabilities: ['t2i', 'i2i'], inputs: { images: { max: refs, roles: ['ref', 'source'] } }, async: 'sync', curated: true, verifiedAt: '2026-12-24' }
})

export interface CapiOptions {
  apiKey(): Promise<string | undefined>
  /** Whether there is one, without reading it. */
  hasKey(): Promise<boolean>
  baseUrl?: string
}

export class CapiAdapter implements ProviderAdapter {
  readonly id = 'capi' as const
  private readonly base: string
  constructor(private readonly options: CapiOptions) { this.base = (options.baseUrl ?? CAPI_BASE).replace(/\/+$/, '') }

  isConfigured(): Promise<boolean> { return this.options.hasKey() }
  async listModels(): Promise<readonly ModelDescriptor[]> { return CAPI_MODELS }

  validate(request: OperationRequest, model: ModelDescriptor): ValidationIssue[] {
    const refs = (request.inputs.source === undefined ? 0 : 1) + (request.inputs.references?.length ?? 0)
    const max = model.inputs.images?.max ?? 0
    return [
      ...((request.prompt ?? '').trim() === '' ? [{ path: 'prompt', message: 'Describe the picture' }] : []),
      ...(refs > max ? [{ path: 'inputs', message: `${model.label} takes at most ${String(max)} pictures at once` }] : []),
    ]
  }

  async submit(request: OperationRequest, model: ModelDescriptor, context: AdapterContext): Promise<SubmitResult> {
    const key = await this.options.apiKey()
    if (key === undefined) throw new AdapterError('auth', 'CAPI has no key. Put CAPI_API_KEY into the server’s media secrets.')
    const sources: string[] = []
    let total = 0
    for (const ref of [...(request.inputs.source === undefined ? [] : [request.inputs.source]), ...(request.inputs.references ?? [])]) {
      const file = await context.readInput(ref)
      total += file.bytes.byteLength
      if (total > INLINE_LIMIT) throw new AdapterError('invalid', 'The reference images are larger than 18 MB in total; use fewer or smaller images')
      sources.push(toDataUrl(file.bytes, file.mediaType))
    }
    // The gateway makes one picture a call: several are several calls, and those that worked are kept when another didn't.
    const n = typeof request.params.n === 'number' ? request.params.n : 1
    const runs = await Promise.allSettled(Array.from({ length: n }, () => this.make(request, model, sources, context, key)))
    const made = runs.flatMap(run => (run.status === 'fulfilled' ? [run.value] : []))
    if (made.length === 0) throw (runs[0] as PromiseRejectedResult).reason
    const usd = made.reduce((sum, { cost }) => sum + (cost ?? 0), 0)
    const cost: ActualCost | undefined = usd === 0 ? undefined : { usd: Math.round(usd * 10_000) / 10_000, source: 'provider' }
    return { kind: 'done', outputs: made.flatMap(({ outputs }) => outputs), ...(cost === undefined ? {} : { cost }) }
  }

  /** One picture, at the model's own door or, when the gateway says that is the wrong one, at the other. */
  private async make(request: OperationRequest, model: ModelDescriptor, sources: readonly string[], context: AdapterContext, key: string): Promise<Made> {
    const [door, other] = FAMILIES[model.remoteId]?.doors ?? (['images', 'chat'] as const)
    try { return await this.ask(door, request, model, sources, context, key) } catch (error) {
      if (!isWrongDoor(error)) throw error
      try { return await this.ask(other, request, model, sources, context, key) } catch (second) { throw isWrongDoor(second) ? error : second }
    }
  }

  private async ask(door: Door, request: OperationRequest, model: ModelDescriptor, sources: readonly string[], context: AdapterContext, key: string): Promise<Made> {
    const prompt = `${request.prompt ?? ''}${FAMILIES[model.remoteId]?.words?.(request.params) ?? ''}`
    const fields = FAMILIES[model.remoteId]?.fields(request.params, sources.length) ?? {}
    const [path, body] = door === 'chat'
      ? ['/chat/completions', { model: model.remoteId, modalities: ['image', 'text'], messages: [{ role: 'user', content: contentOf(prompt, sources) }], ...(Object.keys(fields).length === 0 ? {} : { image_config: fields }) }] as const
      : [sources.length === 0 ? '/images/generations' : '/images/edits', { model: model.remoteId, prompt, ...fields, ...sourcesOf(model.remoteId, sources) }] as const
    const { json } = await jsonRequest(context.fetch, `${this.base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: context.signal, secrets: [key] })
    const outputs = door === 'chat' ? fromChat(json, model.label) : fromImages(json, model.label)
    const ticks = asNumber(asRecord(asRecord(json).usage).cost_in_usd_ticks)
    return { outputs, ...(ticks === undefined ? {} : { cost: ticks / TICKS }) }
  }
}

interface Made { outputs: readonly ProducedFile[]; cost?: number }

/** The gateway's 400 or 404 for a model it has, but not at this address. */
const isWrongDoor = (error: unknown): boolean => error instanceof AdapterError && error.kind === 'invalid' && [400, 404, 405].includes(error.status ?? 0) && /\bmodel\b|endpoint|route|not found|not supported/i.test(error.message)

function contentOf(prompt: string, sources: readonly string[]): unknown {
  if (sources.length === 0) return prompt
  // Labelled pictures keep "the style of image 2" unambiguous.
  return [...sources.flatMap((url, i) => [...(sources.length > 1 ? [{ type: 'text', text: `Image ${String(i + 1)}:` }] : []), { type: 'image_url', image_url: { url } }]), { type: 'text', text: prompt }]
}

/** The pictures of an edit as each company takes them. */
function sourcesOf(remoteId: string, sources: readonly string[]): Record<string, unknown> {
  if (sources.length === 0) return {}
  if (!remoteId.startsWith('grok-')) return { images: sources.map(url => ({ image_url: url })) }
  const images = sources.map(url => ({ type: 'image_url', url }))
  return images.length === 1 ? { image: images[0] } : { images }
}

function fileOf(url: string): ProducedFile | undefined {
  const data = /^data:([^;,]+);base64,(.+)$/s.exec(url)
  if (data !== null) return fileOfBase64(data[2]!, data[1]!)
  return url.startsWith('https://') ? { url, mediaType: 'image/png' } : undefined
}
/** Its bytes say what it is; the gateway's word is second. */
function fileOfBase64(text: string, mediaType: string): ProducedFile { const bytes = new Uint8Array(Buffer.from(text, 'base64')); return { bytes, mediaType: sniffMediaType(bytes) ?? mediaType } }

function fromImages(json: unknown, label: string): ProducedFile[] {
  const outputs = asArray(asRecord(json).data).flatMap(item => {
    const row = asRecord(item); const b64 = asString(row.b64_json); const url = asString(row.url)
    const file = b64 !== undefined ? fileOfBase64(b64, asString(row.mime_type) ?? 'image/png') : url === undefined ? undefined : fileOf(url)
    return file === undefined ? [] : [file]
  })
  if (outputs.length === 0) throw new AdapterError('moderation', `${label} made no picture for this prompt. Its rules may forbid it; try other words.`)
  return outputs
}

function fromChat(json: unknown, label: string): ProducedFile[] {
  const outputs: ProducedFile[] = []; const words: string[] = []; let finish = ''
  for (const each of asArray(asRecord(json).choices)) {
    const choice = asRecord(each); const message = asRecord(choice.message)
    finish = asString(choice.native_finish_reason) ?? asString(choice.finish_reason) ?? finish
    if (typeof message.content === 'string') words.push(message.content)
    for (const part of [...asArray(message.images), ...asArray(message.content)]) {
      const p = asRecord(part); const url = asString(asRecord(p.image_url).url) ?? asString(p.image_url)
      const file = url === undefined ? undefined : fileOf(url)
      if (file !== undefined) outputs.push(file); else if (asString(p.text) !== undefined) words.push(String(p.text))
    }
  }
  if (outputs.length > 0) return outputs
  const text = words.join(' ').trim().slice(0, 240)
  const refused = /content_filter|safety|prohibited|block|recitation/i.test(finish) || /cannot|can't|unable|policy|safety/i.test(text)
  throw new AdapterError(refused ? 'moderation' : 'invalid', `${label} returned no picture${text === '' ? '. Try rephrasing the prompt.' : `: ${text}`}`)
}

