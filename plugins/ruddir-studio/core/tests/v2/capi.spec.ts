import { describe, expect, it } from 'vitest'
import { DEFAULT_IMAGE_MODEL } from '../../src/flagships.ts'
import { validateParams, type AdapterContext, type OperationRequest } from '../../src/v2/contracts.ts'
import { CAPI_MODELS, CapiAdapter } from '../../src/v2/providers/capi.ts'
import { ProviderRegistry } from '../../src/v2/providers/registry.ts'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const KEY = 'sk-capi-test-9d1f'

interface Asked { path: string; auth: string | null; body: Record<string, unknown> }
type Answer = { status?: number; json: unknown }

function setUp(answer: (asked: Asked, n: number) => Answer) {
  const asked: Asked[] = []
  const fetchFn = (async (url: string, init: RequestInit) => {
    const each: Asked = { path: new URL(url).pathname, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) as Record<string, unknown> }
    asked.push(each)
    const { status = 200, json } = answer(each, asked.length)
    return new Response(JSON.stringify(json), { status })
  }) as unknown as typeof fetch
  const context: AdapterContext = { signal: new AbortController().signal, fetch: fetchFn, readInput: async () => ({ bytes: new Uint8Array(PNG), mediaType: 'image/png' }) }
  const adapter = new CapiAdapter({ apiKey: async () => KEY, hasKey: async () => true })
  const make = async (remoteId: string, request: Partial<OperationRequest> = {}) => {
    const model = CAPI_MODELS.find((m) => m.remoteId === remoteId)!
    const { value, issues } = validateParams(model, request.params ?? {})
    expect(issues).toEqual([])
    return adapter.submit({ op: 'generate', modelId: model.id, prompt: 'a lemon', inputs: {}, ...request, params: value }, model, context)
  }
  return { asked, make }
}
const chat = (over: object = {}): Answer => ({ json: { choices: [{ finish_reason: 'stop', message: { content: null, images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${JPEG.toString('base64')}` } }] }, ...over }] } })
const image = (over: object = {}): Answer => ({ json: { data: [{ b64_json: PNG.toString('base64') }], ...over } })
const WRONG_DOOR: Answer = { status: 400, json: { error: { message: 'Model gemini-nano-banana-3 is not for this endpoint' } } }

describe('CAPI', () => {
  it('offers the four flagships for text and pictures, and is what a picture nobody chose a model for is made with', async () => {
    expect(CAPI_MODELS.map((m) => m.id)).toEqual(['capi:gemini-nano-banana-3', 'capi:gemini-3.1-flash-image', 'capi:gpt-image-2.6', 'capi:grok-imagine-image-2.0'])
    for (const m of CAPI_MODELS) expect(m.capabilities).toEqual(['t2i', 'i2i'])
    expect(CAPI_MODELS[0]!.params.find((p) => p.key === 'image_size')).toMatchObject({ values: ['1K', '2K', '4K'] })
    const registry = new ProviderRegistry()
    registry.register(new CapiAdapter({ apiKey: async () => KEY, hasKey: async () => true }))
    expect((await registry.pickDefault({ op: 'generate', inputs: {} }, 'image'))?.id).toBe(DEFAULT_IMAGE_MODEL)
  })

  it('asks Gemini at the chat door, with ratio and size, and trusts the picture\'s bytes over its label', async () => {
    const { asked, make } = setUp(() => chat())
    const made = await make('gemini-nano-banana-3', { params: { aspect_ratio: '16:9', image_size: '4K' } })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ path: '/v1/chat/completions', auth: `Bearer ${KEY}`, body: { model: 'gemini-nano-banana-3', modalities: ['image', 'text'], image_config: { aspect_ratio: '16:9', image_size: '4K' } } })
    expect(made).toMatchObject({ kind: 'done', outputs: [{ mediaType: 'image/jpeg' }] })
  })

  it('leaves an automatic ratio to the model, and labels several pictures', async () => {
    const { asked, make } = setUp(() => chat())
    await make('gemini-3.1-flash-image', { op: 'edit', inputs: { source: { assetId: 'a' }, references: [{ assetId: 'b' }] } })
    expect(asked[0]!.body.image_config).toEqual({ image_size: '1K' })
    const [{ content }] = asked[0]!.body.messages as [{ content: { type: string; text?: string }[] }]
    expect(content.map((p) => p.text ?? p.type)).toEqual(['Image 1:', 'image_url', 'Image 2:', 'image_url', 'a lemon'])
  })

  it('asks GPT Image and Grok at the images door, each with its own words for size and sources', async () => {
    const { asked, make } = setUp(() => image({ usage: { cost_in_usd_ticks: 400_000_000 } }))
    await make('gpt-image-2.6', { params: { aspect_ratio: '3:2', quality: 'high' } })
    await make('gpt-image-2.6', { op: 'edit', inputs: { source: { assetId: 'a' } } })
    const grok = await make('grok-imagine-image-2.0', { op: 'edit', inputs: { source: { assetId: 'a' } }, params: { aspect_ratio: '16:9', resolution: '2k' } })
    expect(asked.map((a) => a.path)).toEqual(['/v1/images/generations', '/v1/images/edits', '/v1/images/edits'])
    expect(asked[0]!.body).toEqual({ model: 'gpt-image-2.6', prompt: 'a lemon\n\nPicture format: 3:2, landscape.', size: '1536x1024', quality: 'high' })
    expect(asked[1]!.body.prompt).toBe('a lemon')
    expect(asked[1]!.body.images).toEqual([{ image_url: expect.stringMatching(/^data:image\/png/) as string }])
    expect(asked[2]!.body).toMatchObject({ resolution: '2k', image: { type: 'image_url' } })
    expect(asked[2]!.body).not.toHaveProperty('aspect_ratio')
    expect(grok).toMatchObject({ cost: { usd: 0.04, source: 'provider' } })
  })

  it('goes to the other door when the gateway says this one is wrong, but not for any other refusal', async () => {
    const moved = setUp((a) => (a.path.endsWith('/chat/completions') ? WRONG_DOOR : image()))
    expect((await moved.make('gemini-nano-banana-3')).kind).toBe('done')
    expect(moved.asked.map((a) => a.path)).toEqual(['/v1/chat/completions', '/v1/images/generations'])
    const shut = setUp(() => WRONG_DOOR)
    await expect(shut.make('gemini-nano-banana-3')).rejects.toThrow('not for this endpoint')
    const refused = setUp(() => ({ status: 401, json: { error: { message: `Invalid key ${KEY}` } } }))
    const error = await refused.make('gemini-nano-banana-3').catch((e: unknown) => e as Error & { kind: string })
    expect(error).toMatchObject({ kind: 'auth' }); expect((error as Error).message).not.toContain(KEY)
    expect(refused.asked).toHaveLength(1)
  })

  it('makes several pictures in as many calls and keeps those that worked', async () => {
    const { asked, make } = setUp((_a, n) => (n === 2 ? { status: 500, json: { error: 'busy' } } : chat()))
    const made = await make('gemini-3.1-flash-image', { params: { n: 3 } })
    expect(asked).toHaveLength(3)
    expect(made.kind === 'done' && made.outputs).toHaveLength(2)
  })

  it('says why there is no picture', async () => {
    const words = setUp(() => ({ json: { choices: [{ finish_reason: 'stop', message: { content: 'I cannot make this.' } }] } }))
    await expect(words.make('gemini-nano-banana-3')).rejects.toMatchObject({ kind: 'moderation' })
  })
})
