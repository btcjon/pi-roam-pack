// Full-size preview of a stage result, in a dark room: ←/→ move through the batch, F marks a favourite, C copies the picture (a video's or a
// recording's words), Esc closes. Beside it the two things done most, the prompt, the facts, where it came from, and the other actions.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Modal } from '@earendil-works/elanor-react'
import { Button, IconButton, SegmentedControl } from '../../kit/index.ts'
import { api, fileUrl, posterUrl, thumbUrl } from '../workbench/api.ts'
import { cacheAssets } from '../workbench/gallery-data.ts'
import { bytes, duration as durationText, usd, when } from '../workbench/format.ts'
import { labelOf } from '../workbench/live.ts'
import type { AssetEdge, AssetRecord } from '../workbench/types.ts'
import { studioBus } from '../studio-bus.ts'
import type { MakeMode } from '../page/studio-store.ts'
import { IconClose, IconRetry } from '../page/icons.tsx'
import { copyImage, copyText, downloadAsset, remixPrompt, sendAssetTo, sendLabel, sendTargets, toggleFav, type SendTarget } from './actions.ts'
import { useAssetRecords } from './data.ts'
import { useDeleteFlow } from './delete-flow.tsx'
import { ts } from './i18n.ts'
import { IconChevronLeft, IconChevronRight, IconCopy, IconDownload, IconHeart, IconImagePlus, IconTrash } from './icons.tsx'
import { useHostName } from '../page/names.ts'
import { StageToasts, toast } from './toast.tsx'

interface Detail { parents: AssetEdge[]; children: AssetEdge[]; nodes: AssetRecord[]; edges: AssetEdge[] }

export interface LightboxProps { mode: MakeMode; assetIds: readonly string[]; startId: string; onClose: () => void }

export function Lightbox({ mode, assetIds, startId, onClose }: LightboxProps) {
  const [currentId, setCurrentId] = useState(startId)
  const [pane, setPane] = useState<'details' | 'lineage'>('details')
  const [detail, setDetail] = useState<Detail | undefined>()
  const { assets } = useAssetRecords([currentId])
  const asset = assets[0]
  const sessionName = useHostName(asset?.sessionId)
  const { ask, dialog: confirm } = useDeleteFlow(mode, (ids) => {
    if (!ids.includes(currentId)) return
    const rest = assetIds.filter((id) => id !== currentId)
    const next = rest[Math.max(0, assetIds.indexOf(currentId) - 1)] ?? rest[0]
    if (next === undefined) onClose(); else setCurrentId(next)
  })

  useEffect(() => {
    let live = true
    setDetail(undefined)
    void Promise.all([api.asset(currentId), api.lineage(currentId)]).then(([one, graph]) => {
      if (!live) return
      cacheAssets([one.asset, ...graph.nodes])
      setDetail({ parents: one.parents, children: one.children, nodes: graph.nodes, edges: graph.edges })
    }, () => undefined)
    return () => { live = false }
  }, [currentId])

  const index = assetIds.indexOf(currentId)
  const go = useCallback((step: number) => { const next = assetIds[index + step]; if (next !== undefined) setCurrentId(next) }, [assetIds, index])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      // A dialog over this one (delete), a browser's own keys (Ctrl+C) and a held key are not for it.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.svs-confirm') !== null) return
      if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else if (asset === undefined || e.repeat) return
      else if (e.key === 'f' || e.key === 'F') void toggleFav(asset)
      else if (e.key === 'c' || e.key === 'C') void copyResult(asset)
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [go, asset])

  const params = useMemo(() => (asset?.params === undefined ? [] : Object.entries(asset.params)), [asset])
  const video = asset?.kind === 'video'
  const label = asset === undefined ? ts('lightbox') : asset.title ?? asset.prompt ?? asset.id
  const send = (target: SendTarget): void => { if (asset !== undefined) { onClose(); sendAssetTo(target, asset) } }
  const targets: SendTarget[] = asset === undefined ? [] : sendTargets(asset.kind)
  const words = asset?.prompt !== undefined && asset.prompt !== ''

  return (
    <Modal.Root open onOpenChange={(next: boolean) => { if (!next) onClose() }}>
      <Modal.Portal>
      <Modal.Backdrop className="svs-lb-dark" />
      <Modal.Viewport>
      <Modal.Popup className="svs-lb" aria-modal="true" aria-label={label}>
        <div className="svs-lb-stage">
          {asset === undefined ? <div className="svs-lb-loading" role="status">{ts('loadingResult')}</div>
            : video ? <video key={asset.id} src={fileUrl(asset.id)} poster={posterUrl(asset.id)} controls autoPlay loop playsInline />
              : <img key={asset.id} src={fileUrl(asset.id)} alt={label} />}
          {index > 0 && <IconButton className="svs-lb-nav is-prev" label={ts('previous')} onClick={() => { go(-1) }} size="md" hierarchy="secondary" icon={<IconChevronLeft size={20} />} />}
          {index >= 0 && index < assetIds.length - 1 && <IconButton className="svs-lb-nav is-next" label={ts('next')} onClick={() => { go(1) }} size="md" hierarchy="secondary" icon={<IconChevronRight size={20} />} />}
          {assetIds.length > 1 && index >= 0 && <span className="svs-lb-count">{ts('positionOf', { n: index + 1, total: assetIds.length })}</span>}
          <div className="svs-lb-keys" role="note" aria-label={ts('keysHead')}>
            {assetIds.length > 1 && <Hint keys={['←', '→']}>{ts('keyBrowse')}</Hint>}
            <Hint keys={['F']}>{ts('keyFavourite')}</Hint>
            <Hint keys={['C']}>{ts('keyCopy')}</Hint>
            <Hint keys={['Esc']}>{ts('keyClose')}</Hint>
          </div>
        </div>
        <aside className="svs-lb-side">
          <div className="svs-lb-head">
            <SegmentedControl<'details' | 'lineage'> id="svs-lb-pane" label={ts('lightbox')} value={pane} onChange={setPane} options={[{ value: 'details', label: ts('details') }, { value: 'lineage', label: ts('lineage') }]} />
            <span className="svs-grow" />
            {asset !== undefined && <IconButton label={asset.favorite ? ts('unfavourite') : ts('favourite')} aria-pressed={asset.favorite} icon={<IconHeart size={15} filled={asset.favorite} />} onClick={() => { void toggleFav(asset) }} />}
            <IconButton label={ts('close')} icon={<IconClose size={14} />} onClick={onClose} />
          </div>
          {asset !== undefined && (asset.kind === 'image' || words) && (
            <div className="svs-lb-main">
              {asset.kind === 'image' && <Button variant="primary" data-send="reference" icon={<IconImagePlus size={15} />} onClick={() => { send('reference') }}>{sendLabel('reference')}</Button>}
              {words && <Button variant="outline" data-remix="" icon={<IconRetry size={15} />} onClick={() => { onClose(); remixPrompt(asset) }}>{ts('remix')}</Button>}
            </div>
          )}
          {asset !== undefined && pane === 'details' && (
            <>
              {asset.prompt !== undefined && (
                <div className="svs-lb-block">
                  <div className="svs-lb-row"><h3>{ts('prompt')}</h3><IconButton label={ts('copyPrompt')} icon={<IconCopy size={14} />} onClick={() => { void copyText(asset.prompt ?? '').then((ok) => { toast(ok ? ts('promptCopied') : ts('copyFailed'), ok ? 'ok' : 'error') }) }} /></div>
                  <p className="svs-lb-prompt">{asset.prompt}</p>
                  {asset.negativePrompt !== undefined && asset.negativePrompt !== '' && <><h3>{ts('negativePrompt')}</h3><p className="svs-lb-prompt">{asset.negativePrompt}</p></>}
                </div>
              )}
              <dl className="svs-kv">
                <dt>{ts('model')}</dt><dd>{asset.modelId !== undefined ? labelOf(asset.modelId) : asset.origin?.model ?? ts('unknownModel')}</dd>
                <dt>{ts('size')}</dt><dd>{asset.width !== undefined ? `${String(asset.width)}×${String(asset.height ?? '')} · ` : ''}{video && asset.durationMs !== undefined ? `${durationText(asset.durationMs)} · ` : ''}{bytes(asset.bytes)}</dd>
                {asset.sessionId !== undefined && (
                  <><dt>{ts('fromChat')}</dt><dd>
                    <span>{sessionName === undefined ? '…' : sessionName ?? ts('sessionUnknown')}</span>
                    {typeof sessionName === 'string' && studioBus.canOpenChat() && <> <Button size="sm" onClick={() => { onClose(); studioBus.openChat(asset.sessionId!) }}>{ts('openChat')}</Button></>}
                  </dd></>
                )}
                <dt>{ts('created')}</dt><dd>{when(asset.createdAt)}</dd>
                {asset.costUsd !== undefined && <><dt>{ts('cost')}</dt><dd>{usd(asset.costUsd)}</dd></>}
                {asset.seed !== undefined && <><dt>{ts('seed')}</dt><dd>{asset.seed}</dd></>}
                {params.length > 0 && <><dt>{ts('params')}</dt><dd>{params.map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</dd></>}
              </dl>
            </>
          )}
          {pane === 'lineage' && <Lineage detail={detail} current={currentId} onOpen={setCurrentId} />}
          {asset !== undefined && (
            <div className="svs-lb-block">
              <h3>{ts('actionsHead')}</h3>
              <div className="svs-lb-actions">
                {targets.map((t) => <Button size="sm" variant="outline" key={t} data-send={t} onClick={() => { send(t) }}>{sendLabel(t)}</Button>)}
                <Button size="sm" onClick={() => { downloadAsset(asset) }} icon={<IconDownload size={15} />}>{ts('download')}</Button>
                <Button size="sm" onClick={() => { ask([asset]) }} icon={<IconTrash size={15} />}>{ts('delete')}</Button>
              </div>
            </div>
          )}
        </aside>
        {confirm}
        <StageToasts over />
      </Modal.Popup>
      </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  )
}

/** One entry of the strip under the picture. */
function Hint({ keys, children }: { keys: readonly string[]; children: ReactNode }) {
  return <span className="svs-lb-key">{keys.map((k) => <kbd key={k}>{k}</kbd>)}{children}</span>
}

/** Copies the picture itself; of a video or a recording, its words. */
async function copyResult(asset: AssetRecord): Promise<void> {
  const image = asset.kind === 'image'
  const ok = image ? await copyImage(asset) : asset.prompt !== undefined && await copyText(asset.prompt)
  toast(ts(ok ? (image ? 'imageCopied' : 'promptCopied') : 'copyFailed'), ok ? 'ok' : 'error')
}

function Lineage({ detail, current, onOpen }: { detail: Detail | undefined; current: string; onOpen: (id: string) => void }) {
  const nodes = useMemo(() => new Map((detail?.nodes ?? []).map((n) => [n.id, n])), [detail])
  if (detail === undefined) return <div className="svs-lb-loading" role="status">{ts('loadingResult')}</div>
  if (detail.edges.length === 0) return <p className="svs-muted">{ts('lineageEmpty')}</p>
  // Depth relative to the current asset: ancestors negative, descendants positive.
  const depth = new Map<string, number>([[current, 0]])
  const up = (id: string, d: number): void => { for (const e of detail.edges.filter((x) => x.childId === id)) if (!depth.has(e.parentId)) { depth.set(e.parentId, d - 1); up(e.parentId, d - 1) } }
  const down = (id: string, d: number): void => { for (const e of detail.edges.filter((x) => x.parentId === id)) if (!depth.has(e.childId)) { depth.set(e.childId, d + 1); down(e.childId, d + 1) } }
  up(current, 0); down(current, 0)
  const levels = new Map<number, string[]>()
  for (const [id, d] of depth) levels.set(d, [...(levels.get(d) ?? []), id])
  const ordered = [...levels.entries()].sort((a, b) => a[0] - b[0])
  const roleOf = (child: string): string => detail.edges.find((e) => e.childId === child)?.role ?? ''
  return (
    <div className="svs-lb-block">
      {ordered.map(([level, ids]) => (
        <div key={level} className="svs-lb-block">
          <h3>{level < 0 ? ts('parents') : level > 0 ? ts('children') : ts('thisAsset')}</h3>
          <div className="svs-lineage">
            {ids.map((id) => {
              const n = nodes.get(id)
              return (
                <button key={id} type="button" className="svs-lineage-item" aria-current={id === current} onClick={() => { onOpen(id) }} title={n?.prompt ?? id}>
                  <span>{n !== undefined ? <img src={thumbUrl(id, 128)} alt="" loading="lazy" /> : null}</span>
                  <span>{level > 0 ? roleOf(id).replace(/_/g, ' ') : n?.kind ?? ''}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
