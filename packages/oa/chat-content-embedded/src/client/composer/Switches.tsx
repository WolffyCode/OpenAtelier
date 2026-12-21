/** What the conversation's agent lets the user set besides model and mode, drawn by type from its own description. */
import { useCallback, useRef, useState, type ChangeEvent } from 'react'
import { MenuSurface, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AgentSwitch, ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useWords } from './locales.ts'
import { usePopup } from './popup.ts'
import css from './Switches.module.css'
import shared from './Composer.module.css'

const ICON_SIZE = 15

function SwitchRow({ entry, model, isSaving }: { entry: AgentSwitch; model: ComposerModel; isSaving: boolean }) {
  const { id, name, description } = entry
  const turn = useCallback((value: boolean) => { model.setSwitch(id, value) }, [model, id])
  const pick = useCallback((event: ChangeEvent<HTMLSelectElement>) => { model.setSwitch(id, event.target.value) }, [model, id])
  return <div className={css.row} data-agent-switch={id}>
    <div className={css.words}>{name}{description !== '' && <span className={css.detail}>{description}</span>}</div>
    {entry.type === 'boolean'
      ? <Switch checked={entry.currentValue} disabled={isSaving} label={name} onChange={turn} />
      : <select value={entry.currentValue} disabled={isSaving} aria-label={name} onChange={pick}>
        {entry.options.map(option => <option key={option.value} value={option.value}>{option.name}</option>)}
      </select>}
  </div>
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
    {open && <MenuSurface role="dialog" aria-label={t('advanced')} className={[shared.popover, css.panel].join(' ')}>
      {snapshot.switches.map(entry => <SwitchRow key={entry.id} entry={entry} model={model} isSaving={snapshot.isSaving} />)}
      {snapshot.error !== null && <p role="alert" className={css.failure}>{snapshot.error.message}</p>}
    </MenuSurface>}
  </div>
}
