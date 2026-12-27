// The capability-gated chips of a mode. Everything shown is derived from the chosen model's ParamSpecs (params.ts) and the mode's op.
import type { ModeDraft, MakeMode } from '../page/studio-store.ts'
import type { ModelDescriptor, Operation, ParamValue } from '../workbench/types.ts'
import type { StylePrompt } from '../workbench/styles-data.ts'
import { AspectChip, AudioChip, CountChip, CreativityIcon, DurationChip, EditSegment, EnumChip, KeepMotionChip, ParamsChip, QuickPills, ratioName, ReferenceChip, ScaleSegment, Sep, SliderChip, StyleChip } from './chips.tsx'
import { prt } from './i18n.ts'
import { IconEdit, IconGauge } from './icons.tsx'
import { editModeOf, strengthPercent } from './logic.ts'
import { ModelPicker } from './ModelPicker.tsx'
import type { PickerEntry } from './models.ts'
import { aspectValues, BRUSH, countRange, durationSteps, effective, pictureSize, promotedKeys, quickRatios, remainingSpecs, scaleOptions, specOf, STRENGTH, UI, type EditMode } from './params.ts'

export interface ChipRowProps {
  mode: MakeMode
  op: Operation
  model: ModelDescriptor | undefined
  draft: ModeDraft
  entries: readonly PickerEntry[]
  /** Reference slot state for the image mode's Reference chip. */
  reference?: { count: number; disabledReason: string | undefined } | undefined
  onPickModel: (model: ModelDescriptor) => void
  onParam: (key: string, value: ParamValue | undefined) => void
  onEditMode: (mode: EditMode) => void
  onStyle: (style: StylePrompt | undefined) => void
  onOpenReference: (anchor: HTMLElement) => void
}

/** `castor` → `Castor`: the services write their voices small. */
const voiceName = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1)
/** `pt-BR` → `Brazilian Portuguese`, as the browser names it. */
export function languageName(code: string): string {
  if (code === 'auto') return prt('languageAuto')
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code } catch { return code }
}

/** The picture's shape, size and number as pills above the chips. */
export function QuickRow({ model, draft, onParam }: Pick<ChipRowProps, 'model' | 'draft' | 'onParam'>) {
  const specs = model?.params ?? []
  const text = (key: string): string | undefined => { const v = effective(specs, draft.params, key); return typeof v === 'string' ? v : undefined }
  const ratios = aspectValues(specs)
  const size = pictureSize(specs)
  const count = countRange(specs)
  if (ratios === undefined && size === undefined && count === undefined) return null
  const ratio = text('aspect_ratio')
  const quick = quickRatios(ratios ?? [])
  const n = effective(specs, draft.params, 'n')
  const pick = (v: string): void => { onParam('aspect_ratio', v) }
  return (
    <div className="svp-quick" data-quick="">
      {quick.length > 1 && <QuickPills label={prt('aspect')} values={quick} value={ratio} name={ratioName} onChange={pick} />}
      {ratios !== undefined && ratios.length > (quick.length > 1 ? quick.length : 0) && <AspectChip values={ratios} value={ratio} more={quick.length > 1 && quick.includes(ratio ?? '')} onChange={pick} />}
      {ratios !== undefined && size !== undefined && <Sep />}
      {size !== undefined && <QuickPills label={prt('resolution')} values={size.values} value={text(size.key)} name={(v) => v.replace(/k$/, 'K')} onChange={(v) => { onParam(size.key, v) }} />}
      {count !== undefined && <><Sep /><CountChip range={count} value={typeof n === 'number' ? n : count.min} onChange={(v) => { onParam('n', v) }} /></>}
    </div>
  )
}

export function ChipRow(p: ChipRowProps) {
  const { mode, model, draft } = p
  const specs = model?.params ?? []
  const params = draft.params
  const val = (key: string): ParamValue | undefined => effective(specs, params, key)
  const aspects = aspectValues(specs)
  const duration = durationSteps(specs)
  const scales = scaleOptions(specs)
  const resolution = specOf(specs, 'resolution')
  const target = specOf(specs, 'target_resolution')
  const audio = specOf(specs, 'generate_audio')
  const creativity = specOf(specs, 'creativity')
  const strengthSpec = specOf(specs, 'strength')
  const keepMotion = specOf(specs, 'keep_motion')
  const editMode = editModeOf(draft)
  const masked = mode === 'edit' && editMode !== 'edit'
  const showStrength = masked || (strengthSpec !== undefined && (mode === 'edit' || mode === 'restyle'))
  const size = mode === 'image' ? pictureSize(specs) : undefined
  const rest = remainingSpecs(specs, [...promotedKeys(mode), ...(size === undefined ? [] : [size.key])])
  const negative = { enabled: mode !== 'enhance' && mode !== 'voice', value: typeof params[UI.negative] === 'string' ? (params[UI.negative] as string) : '' }
  const picker = <ModelPicker entries={p.entries} current={model} onPick={p.onPickModel} />

  const aspect = aspects === undefined ? null : <AspectChip values={aspects} value={typeof val('aspect_ratio') === 'string' ? (val('aspect_ratio') as string) : undefined} onChange={(v) => { p.onParam('aspect_ratio', v) }} />
  const resolutionChip = resolution?.type === 'enum' ? <EnumChip label={prt('resolution')} values={resolution.values} value={typeof val('resolution') === 'string' ? (val('resolution') as string) : undefined} onChange={(v) => { p.onParam('resolution', v) }} /> : null
  const strengthChip = !showStrength ? null : (
    <SliderChip label={prt('strength')} icon={<IconGauge size={16} />} value={strengthPercent(specs, params)} min={STRENGTH.min} max={STRENGTH.max} step={1} format={(v) => `${v}%`} onChange={(v) => { p.onParam(UI.strength, v) }} />
  )
  const settings = <ParamsChip specs={rest} params={params} negative={negative} onParam={p.onParam} onNegative={(v) => { p.onParam(UI.negative, v === '' ? undefined : v) }} />

  switch (mode) {
    case 'voice': {
      const text = (key: string): string | undefined => { const v = val(key); return typeof v === 'string' ? v : undefined }
      const voice = specOf(specs, 'voice'); const language = specOf(specs, 'language'); const speed = specOf(specs, 'speed')
      return (
        <>
          {picker}
          {voice?.type === 'enum' && <EnumChip label={prt('voice')} values={voice.values} value={text('voice')} name={voiceName} searchable onChange={(v) => { p.onParam('voice', v) }} />}
          {language?.type === 'enum' && <EnumChip label={prt('language')} values={language.values} value={text('language')} name={languageName} searchable onChange={(v) => { p.onParam('language', v) }} />}
          {speed?.type === 'number' && <SliderChip label={prt('speed')} icon={<IconGauge size={16} />} value={typeof val('speed') === 'number' ? (val('speed') as number) : 1} min={speed.min} max={speed.max} step={speed.step ?? 0.05} format={(v) => `${String(Math.round(v * 100) / 100)}×`} onChange={(v) => { p.onParam('speed', v) }} />}
          {settings}
        </>
      )
    }
    case 'image': return (
      <>
        {picker}
        <StyleChip styleId={typeof params[UI.styleId] === 'string' ? (params[UI.styleId] as string) : undefined} onChange={p.onStyle} />
        {p.reference !== undefined && <ReferenceChip count={p.reference.count} disabledReason={p.reference.disabledReason} onOpen={p.onOpenReference} />}
        {settings}
      </>
    )
    case 'video': return (
      <>
        {picker}
        {(duration !== undefined || aspect !== null || resolutionChip !== null || audio !== undefined) && <Sep />}
        {duration !== undefined && <DurationChip steps={duration} value={typeof val('duration') === 'number' ? (val('duration') as number) : Number(val('duration') ?? duration.steps[0])} onChange={(n) => { p.onParam('duration', duration.asString ? String(n) : n) }} />}
        {aspect}{resolutionChip}
        {audio?.type === 'boolean' && <AudioChip checked={typeof val('generate_audio') === 'boolean' ? (val('generate_audio') as boolean) : audio.default === true} onChange={(v) => { p.onParam('generate_audio', v) }} />}
        {settings}
      </>
    )
    case 'edit': return (
      <>
        <EditSegment value={editMode} onChange={p.onEditMode} />
        {picker}
        {(masked || strengthChip !== null) && <Sep />}
        {masked && (
          <SliderChip label={prt('brush')} icon={<IconEdit size={16} />} value={typeof params[UI.brush] === 'number' ? (params[UI.brush] as number) : BRUSH.default} min={BRUSH.min} max={BRUSH.max} step={1} format={(v) => prt('pxUnit', { n: v })} onChange={(v) => { p.onParam(UI.brush, v) }} />
        )}
        {strengthChip}
        {settings}
      </>
    )
    case 'enhance': return (
      <>
        {picker}
        {(scales !== undefined || target !== undefined || creativity !== undefined) && <Sep />}
        {scales !== undefined && <ScaleSegment options={scales.options} value={val(scales.key)} onChange={(v) => { p.onParam(scales.key, v) }} />}
        {target?.type === 'enum' && <EnumChip label={prt('target')} values={target.values} value={typeof val('target_resolution') === 'string' ? (val('target_resolution') as string) : undefined} onChange={(v) => { p.onParam('target_resolution', v) }} />}
        {creativity !== undefined && (creativity.type === 'number' || creativity.type === 'integer') && (
          <SliderChip label={prt('creativity')} icon={<CreativityIcon />} value={typeof val('creativity') === 'number' ? (val('creativity') as number) : creativity.min} min={creativity.min} max={creativity.max} step={creativity.type === 'integer' ? 1 : (creativity.type === 'number' ? creativity.step ?? 0.05 : 1)}
            format={(v) => (creativity.max <= 1 ? `${Math.round(v * 100)}%` : String(Math.round(v * 100) / 100))} onChange={(v) => { p.onParam('creativity', v) }} />
        )}
        {settings}
      </>
    )
    case 'restyle': return (
      <>
        {picker}
        <StyleChip styleId={typeof params[UI.styleId] === 'string' ? (params[UI.styleId] as string) : undefined} onChange={p.onStyle} />
        {strengthChip}
        {keepMotion?.type === 'boolean' && <KeepMotionChip checked={typeof val('keep_motion') === 'boolean' ? (val('keep_motion') as boolean) : keepMotion.default === true} onChange={(v) => { p.onParam('keep_motion', v) }} />}
        {resolutionChip}
        {settings}
      </>
    )
  }
}
