// Model chip + searchable picker: rows grouped Recommended / Subscriptions / provider, name + provider, one line of description, badges and price
// ("Included" on subscriptions). Models of providers that aren't connected stay folded until asked for or searched; their rows open the settings.
import { useMemo, useState } from 'react'
import { Button, Chip, Combobox, type ComboboxOption } from '../../kit/index.ts'
import type { ModelDescriptor } from '../workbench/types.ts'
import { monogram } from '../gallery/info.ts'
import { prt } from './i18n.ts'
import { IconCheck, IconChevron } from './icons.tsx'
import { isSubscription, providerName, type PickerEntry } from './models.ts'
import { openStudioSettings } from './settings.ts'

export function Mono({ label, large = false }: { label: string; large?: boolean }) {
  return <span className={large ? 'svp-mono svp-mono--lg' : 'svp-mono'} aria-hidden="true" data-mono={monogram(label)} />
}

/** The badges that say what a model is for. */
const TIERS: readonly string[] = [prt('badgeFlagship'), prt('badgeFast'), prt('badge4k')]

interface Option extends ComboboxOption { entry: PickerEntry }

export function ModelPicker({ entries, current, onPick }: { entries: readonly PickerEntry[]; current: ModelDescriptor | undefined; onPick: (model: ModelDescriptor) => void }) {
  const [query, setQuery] = useState('')
  const [unfolded, setUnfolded] = useState(false)
  const idle = entries.filter((e) => !e.configured).length
  // Nothing connected: folding would leave an empty list. A search looks through all of them.
  const all = unfolded || query.trim() !== '' || idle === entries.length
  const options = useMemo<Option[]>(() => entries.filter((entry) => all || entry.configured).map((entry) => ({
    value: entry.model.id, label: entry.model.label, group: entry.group, entry,
    keywords: `${entry.model.provider} ${providerName(entry.model.provider)} ${entry.model.id} ${entry.badges.join(' ')} ${entry.alsoVia.join(' ')}`,
  })), [entries, all])
  const name = current?.label ?? prt('modelNone')
  return (
    <Combobox<Option> options={options} value={current?.id} label={prt('model')} placeholder={prt('modelSearch')} emptyText={prt('modelEmpty')} side="top" width={456} maxHeight={480}
      optionHeight={76} className="svp-model-pop" query={query} onQueryChange={setQuery} onOpenChange={(open) => { if (!open) { setQuery(''); setUnfolded(false) } }}
      resultsText={(n) => prt('modelCount', { n })}
      renderOption={(o, { selected }) => {
        const e = o.entry
        return (
          <div className="svp-mrow" data-nokey={e.configured ? undefined : ''} data-recommended={e.recommended ? '' : undefined}>
            <Mono label={e.model.label} large />
            <span className="svp-mmain">
              <span className="svp-mname"><span>{e.model.label}</span><em>{providerName(e.model.provider)}</em></span>
              <span className="svp-mdesc">{e.description}</span>
              <span className="svp-badges">
                {e.badges.map((b) => <span key={b} className="svp-badge" data-kind={TIERS.includes(b) ? 'tier' : undefined}>{b}</span>)}
                {e.price !== undefined && <span className="svp-badge" data-kind="price">{e.price}</span>}
                {e.alsoVia.length > 0 && <span className="svp-badge" data-kind="also">{prt('alsoVia', { providers: e.alsoVia.join(', ') })}</span>}
              </span>
            </span>
            {!e.configured && <span className="svp-addkey" title={isSubscription(e.model.provider) ? prt('noSignInHint') : prt('noKeyHint')}>{isSubscription(e.model.provider) ? prt('signIn') : prt('addKey')}</span>}
            {e.configured && selected && <IconCheck className="svp-mcheck" size={16} />}
          </div>
        )
      }}
      footer={(
        <div className="svp-model-foot">
          {idle > 0 && idle < entries.length && query.trim() === ''
            ? <Button size="sm" className="svp-fold" aria-expanded={unfolded} data-model-fold="" icon={<IconChevron size={14} />} onClick={() => { setUnfolded((on) => !on) }}>{prt(unfolded ? 'modelsLess' : 'modelsMore', { n: idle })}</Button>
            : <span>{prt('modelCount', { n: entries.length })}</span>}
          <Button size="sm" onClick={() => { openStudioSettings() }}>{prt('modelManage')}</Button>
        </div>
      )}
      onChange={(_value, o) => { if (o.entry.configured) onPick(o.entry.model); else openStudioSettings() }}>
      <Chip icon={current === undefined ? undefined : <Mono label={current.label} />} chevron aria-label={`${prt('model')}: ${name}`} selected={current !== undefined}>{name}</Chip>
    </Combobox>
  )
}
