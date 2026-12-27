/**
 * The image models Studio recommends, best first: their names at the providers that have them, a badge and one line about each. Pure data,
 * read by the CAPI adapter and by the page's model picker.
 */
export interface Flagship { remoteId: string; label: string; badge: 'flagship' | 'fast'; about: string }

export const FLAGSHIPS: readonly Flagship[] = [
  { remoteId: 'gemini-nano-banana-3', label: 'Nano Banana 3', badge: 'flagship', about: 'Google’s best for detail, text in pictures and edits' },
  { remoteId: 'gemini-3.1-flash-image', label: 'Gemini 3.1 Flash Image', badge: 'fast', about: 'Quick Gemini pictures for drafts and variations' },
  { remoteId: 'gpt-image-2.6', label: 'GPT Image 2.6', badge: 'flagship', about: 'OpenAI’s best at following a long prompt' },
  { remoteId: 'grok-imagine-image-2.0', label: 'Grok Imagine 2.0', badge: 'flagship', about: 'xAI’s photographic look, up to 2K' },
]

/** What a new picture is made with once CAPI has its key. */
export const DEFAULT_IMAGE_MODEL = 'capi:gemini-nano-banana-3'
