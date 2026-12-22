/** What the conversation's agent lets the user set besides model and mode, drawn by type. */
import { useCallback, useId, useRef, useState, type ChangeEvent } from 'react'
import { Button, MenuSurface, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AgentSwitch, ComposerModel, Snapshot, SwitchChange, SwitchValue } from '@openatelier/chat-composer-model'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useWords } from './locales.ts'
import { usePopup, useRoomInCard } from './popup.ts'
import css from './Switches.module.css'
import shared from './Composer.module.css'

const ICON_SIZE = 15

type Words = ReturnType<typeof useWords>

function nameOf({ kind, name, isFixed }: AgentSwitch, t: Words): string {
  switch (kind) {
    case 'own': return name
    case 'persona': return t(isFixed === true ? 'personaFixed' : 'persona')
    case 'fallback': return t('fallback')
  }
}

interface OrderProps {
  readonly name: string
  readonly options: readonly SwitchValue[]
  readonly chosen: readonly string[]
  readonly isLocked: boolean
  readonly choose: (values: readonly string[]) => void
}

/** Several values in the order they were ticked, which their numbers show. */
function OrderedChoice({ name, options, chosen, isLocked, choose }: OrderProps) {
  const toggle = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const { value, checked } = event.target
    const others = chosen.filter(id => id !== value)
    choose(checked ? [...others, value] : others)
  }, [chosen, choose])
  return <div className={css.order} role="group" aria-label={name}>
    {options.map(({ value, name: label }) => {
      const place = chosen.indexOf(value) + 1
      return <label key={value} className={css.choice}>
        <input type="checkbox" value={value} checked={place > 0} disabled={isLocked} onChange={toggle} />
        <span className={css.words}>{label}</span>
        {place > 0 && <span className={css.place}>{place}</span>}
      </label>
    })}
  </div>
}

function SwitchRow({ entry, model, isBusy }: { entry: AgentSwitch; model: ComposerModel; isBusy: boolean }) {
  const t = useWords()
  const noteId = useId()
  const { id, description, type, isFixed, asksFirst } = entry
  const name = nameOf(entry, t)
  const [wanted, setWanted] = useState<SwitchChange>()
  const set = useCallback((value: SwitchChange) => {
    if (asksFirst === true) setWanted(value)
    else model.setSwitch(id, value)
  }, [model, id, asksFirst])
  const pick = useCallback((event: ChangeEvent<HTMLSelectElement>) => { set(event.target.value) }, [set])
  const leave = useCallback(() => { setWanted(undefined) }, [])
  const goAhead = useCallback(() => {
    if (wanted !== undefined) model.setSwitch(id, wanted)
    setWanted(undefined)
  }, [model, id, wanted])
  const isLocked = isBusy || isFixed === true
  const labelOf = ({ value, name: label }: SwitchValue) => value === '' ? t('noPersona') : label
  const { fileMode, unasked } = type === 'select' ? entry : {}
  return <div className={css.entry} data-agent-switch={id}>
    <div className={css.row}>
      <div className={css.words}>{name}</div>
      {type === 'boolean' && <Switch checked={entry.currentValue} disabled={isLocked} label={name} onChange={set} />}
      {type === 'select' && isFixed === true && <span className={css.fixed}>{entry.options.map(labelOf).join('')}</span>}
      {type === 'select' && isFixed !== true && <select value={entry.currentValue} disabled={isLocked} aria-label={name}
        aria-describedby={noteId} onChange={pick}>
        {entry.options.map(option => <option key={option.value} value={option.value}>{labelOf(option)}</option>)}
      </select>}
    </div>
    {description !== '' && <div className={css.detail}>{description}</div>}
    {(fileMode !== undefined || unasked !== undefined) && <div id={noteId} className={css.note}>
      {fileMode !== undefined && <div>{t('fileMode', { mode: fileMode })}</div>}
      {unasked !== undefined && <div className={css.caution}>{t('unasked', { names: unasked.join(', ') })}</div>}
    </div>}
    {type === 'order' && <OrderedChoice name={name} options={entry.options} chosen={entry.currentValue} isLocked={isLocked} choose={set} />}
    {wanted !== undefined && <div className={css.confirm} role="alertdialog" aria-label={name}>
      <div className={css.caution}>{t('unknownSwitch')}</div>
      <div className={css.answers}>
        <Button size="sm" variant="outline" onClick={leave}>{t('cancel')}</Button>
        <Button size="sm" variant="outline" onClick={goAhead}>{t('changeAnyway')}</Button>
      </div>
    </div>}
  </div>
}

function Panel({ snapshot, model }: { snapshot: Snapshot; model: ComposerModel }) {
  const t = useWords()
  const root = useRef<HTMLDivElement>(null)
  useRoomInCard(root)
  const isBusy = snapshot.isSaving || snapshot.isChangingDirectory
  return <MenuSurface ref={root} role="dialog" aria-label={t('advanced')} className={[shared.popover, css.panel].join(' ')}>
    <div className={css.entries}>
      {snapshot.switches.map(entry => <SwitchRow key={entry.id} entry={entry} model={model} isBusy={isBusy} />)}
      {snapshot.error !== null && <p role="alert" className={css.failure}>{snapshot.error.message}</p>}
    </div>
  </MenuSurface>
}

/**
 * Open the agent's own settings from the toolbar.
 * @param props - the settings, their owner and whether the button has room for its name.
 * @returns the button and its panel.
 */
export function Switches({ snapshot, model, showName }: { snapshot: Snapshot; model: ComposerModel; showName: boolean }) {
  const t = useWords()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, open, () => { setOpen(false) })
  return <div ref={root}>
    <button type="button" className={css.button} aria-label={t('advanced')} title={t('advanced')} aria-haspopup="dialog" aria-expanded={open}
      data-agent-switches="" onClick={() => { setOpen(!open) }}>
      <Icon name="lucide/sliders-horizontal" size={ICON_SIZE} />{showName && t('advanced')}
    </button>
    {open && <Panel snapshot={snapshot} model={model} />}
  </div>
}
