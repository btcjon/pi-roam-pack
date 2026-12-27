// Example prompts for the empty state. Built-in sets (no network, no third-party images: they are words only), or the chosen model's own examples
// when the host knows them (api.examples, Replicate models with a token): only their prompts are used, never their hot-linked thumbnails.
import { useEffect, useState } from 'react'
import { api } from '../workbench/api.ts'

export interface Example { id: string; caption: string; prompt: string }
export type ExampleKind = 'image' | 'video'

export const BUILTIN_EXAMPLES: Record<ExampleKind, readonly Example[]> = {
  image: [
    { id: 'img-product', caption: 'Product shot on dark stone', prompt: 'Studio product photograph of a matte black ceramic coffee cup on dark slate, single soft key light from the left, thin rim light, faint steam, shallow depth of field, 85mm' },
    { id: 'img-portrait', caption: 'Golden hour portrait', prompt: 'Portrait of a woman in sunglasses holding a bunch of daisies, golden hour backlight, shallow depth of field, grain of a 35mm film photograph' },
    { id: 'img-isometric', caption: 'Isometric tiny workshop', prompt: 'Isometric miniature of a tidy maker workshop at night, warm desk lamp, tools on a pegboard, soft clay materials, dark neutral background, crisp shadows' },
    { id: 'img-poster', caption: 'Poster with large type', prompt: 'Minimal event poster, the words "NIGHT SHIFT" in large condensed white letters, one cyan neon line across deep black, generous empty space, Swiss layout' },
    { id: 'img-tower', caption: 'Glass tower, looking up', prompt: 'Looking straight up at a glass skyscraper, strong perspective lines, clear blue sky, architectural photography' },
    { id: 'img-icon', caption: 'App icon in smoked glass', prompt: 'App icon of a folded paper plane made of smoked glass, soft cyan edge light, dark rounded square background, centred, no text' },
  ],
  video: [
    { id: 'vid-waterfall', caption: 'Waterfall with a rainbow', prompt: 'Slow push-in toward a waterfall, rainbow in the mist, a lone hiker watching, golden hour, gentle handheld motion' },
    { id: 'vid-city', caption: 'City at dusk, time-lapse', prompt: 'Time-lapse of a city skyline at dusk, lights switching on, clouds streaking past, smooth locked-off camera' },
    { id: 'vid-wave', caption: 'Wave in slow motion', prompt: 'A turquoise ocean wave curling and breaking in slow motion, sunlight through the water, macro detail of the spray' },
    { id: 'vid-fog', caption: 'Fog rolling through pines', prompt: 'Fog slowly rolling through a pine forest at sunrise, shafts of light, drifting camera at ground level' },
  ],
}

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text)
const asText = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)

/** How many starters the empty page has. */
export const STARTERS = 6

/** The starters: the model's own prompts where available (topped up with the built-in set), else the built-in set. */
export function useExamples(kind: ExampleKind, modelId: string | undefined): readonly Example[] {
  const [remote, setRemote] = useState<readonly Example[]>([])
  useEffect(() => {
    setRemote([])
    if (modelId === undefined || !modelId.startsWith('replicate:')) return
    let live = true
    api.examples(modelId).then((r) => {
      if (!live || !r.available) return
      const out: Example[] = []
      for (const [i, e] of r.examples.entries()) {
        const prompt = asText(e.input?.['prompt']) ?? asText(e.summary)
        if (prompt === undefined) continue
        out.push({ id: `model-${String(i)}`, caption: clip(asText(e.title) ?? prompt, 46), prompt })
        if (out.length === STARTERS) break
      }
      setRemote(out)
    }, () => undefined)
    return () => { live = false }
  }, [modelId])
  return [...remote, ...BUILTIN_EXAMPLES[kind]].slice(0, STARTERS)
}
