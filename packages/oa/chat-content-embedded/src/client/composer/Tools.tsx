/** Controls that operate on the resident DSH editor. */
import { useCallback, useContext, useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { tellOfTaker, useWords } from './locales.ts'
import css from './Composer.module.css'
import { ModePicker } from './ModePicker.tsx'
import { PlanningMark } from './PlanningMark.tsx'
import { ContextRing } from './ContextRing.tsx'
import { ModelPicker } from './Picker.tsx'
import type { ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { ComposerHostContext } from './host.ts'
import { ForgePicker } from './ForgePicker.tsx'
import { usePopup } from './popup.ts'

const TOOL_SIZE = 16
const STOP_SIZE = 11

function Attach({ bar, snapshot, model }: {
  bar: ComposerBarViewProps
  snapshot: Snapshot | undefined
  model: ComposerModel | undefined
}) {
  const t = useWords()
  const host = useContext(ComposerHostContext)
  const [open, setOpen] = useState<'menu' | 'forge' | false>(false)
  const anchor = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setOpen(false) }, [])
  usePopup(anchor, !!open, close, open === 'forge' ? () => { bar.draft.editor?.focus() } : undefined)
  function pick(kind: 'images' | 'files') {
    setOpen(false)
    picker.pick(kind)
  }
  const picker = bar.filePicker
  const plan = snapshot?.switches.find(item => item.category === 'planning' && item.type === 'boolean')
  return <div ref={anchor} className={css.anchor}>
    <button type="button" className={css.add} disabled={bar.locked || (!picker.enabled && !plan)} aria-label={t('attach')}
      title={t('attach')} aria-haspopup="menu" aria-expanded={!!open} onClick={() => { setOpen(open ? false : 'menu') }}>
      <Icon name="lucide/plus" size={TOOL_SIZE} />
    </button>
    {open === 'menu' && <MenuSurface role="menu" className={[css.popover, css.attachMenu].join(' ')}>
      <button className={css.attachItem} disabled={!picker.enabled} role="menuitem" type="button" onClick={() => { pick('images') }}>
        <Icon name="lucide/image" size={15} />{t('images')}</button>
      <button className={css.attachItem} disabled={!picker.enabled} role="menuitem" type="button" onClick={() => { pick('files') }}><Icon name="lucide/file-text" size={15} />{t('files')}</button>
      {plan && model && <button type="button" className={css.attachItem} role="menuitemcheckbox" aria-checked={plan.currentValue === true}
        disabled={!snapshot?.canSetSwitches} onClick={() => {
          model.setSwitch(plan.id, plan.currentValue !== true)
          setOpen(false)
        }}><Icon name="lucide/list" size={15} />{t('planMode')}
        {plan.currentValue === true && <span className={css.planCheck}><Icon name="actions/checked" size={15} /></span>}
      </button>}
      {host?.forge && bar.sessionId && <button type="button" className={css.attachItem} role="menuitem" onClick={() => { setOpen('forge') }}>
        <Icon name="lucide/git-fork" size={15} />{t('forge')}</button>}
    </MenuSurface>}
    {open === 'forge' && host && bar.sessionId && <ForgePicker forge={host.forge} session={bar.sessionId} bar={bar} close={close} />}
  </div>
}

function Actions({ bar, snapshot }: { bar: ComposerBarViewProps; snapshot: Snapshot | undefined }) {
  const t = useWords()
  const { primary } = bar
  const { sends, handover } = snapshot ?? {}
  let label = primary?.label
  // DSH's bar has words for what joins the turn and what waits for it only.
  if (primary?.kind === 'send' && sends === 'interrupt') label = t('interruptAndSend')
  if (primary?.kind === 'send' && sends === 'queueFor' && handover) label = tellOfTaker('queueFor', handover, t)
  return <>
    {bar.showsInterrupt && <button type="button" className={css.send} data-action="stop" aria-label={bar.t('input.stop')}
      onMouseDown={bar.keepFocus} onClick={bar.stop} disabled={!bar.stop}>
      <Icon name="lucide/square" size={STOP_SIZE} />
    </button>}
    {primary && <button type="button" className={css.send} data-action={primary.kind} title={label}
      aria-label={label} aria-busy={primary.kind === 'sending'} disabled={primary.disabled}
      onMouseDown={bar.keepFocus} onClick={primary.onPress}>
      {primary.kind === 'stop' ? <Icon name="lucide/square" size={STOP_SIZE} /> : <Icon name="lucide/arrow-up" size={TOOL_SIZE} />}
    </button>}
  </>
}

/**
 * Render the toolbar and the host's activity seat.
 * @param props - DSH controls and the Session snapshot.
 * @returns the toolbar.
 */
export function Tools({ bar, model, snapshot, expanded, toggle }: {
  expanded: boolean
  toggle: () => void
  bar: ComposerBarViewProps
  model: ComposerModel | undefined
  snapshot: Snapshot | undefined
}) {
  const t = useWords()
  const label = expanded ? t('collapseEditor') : t('expandEditor')
  const active = bar.hasInput && bar.sessionId !== undefined
  return <div className={css.toolbar}
    data-changing-directory={snapshot?.isChangingDirectory ? '' : undefined}>
    {bar.typingElsewhere && <span data-composer-typing-elsewhere="" role="status">{bar.t('input.typingElsewhere')}</span>}
    <div className={css.controls} hidden={bar.activity || bar.typingElsewhere}>
      <Attach bar={bar} model={model} snapshot={snapshot} />
      {model && snapshot && <ModePicker snapshot={snapshot} model={model} />}
      {model && snapshot && <PlanningMark model={model} snapshot={snapshot} />}
      {active && bar.renderChild('conversation.input.left', {})}
      <span className={css.space} />
      {active && bar.renderChild('conversation.input.right', {})}
      {model && snapshot && snapshot.phase !== 'draft' && <ContextRing usage={snapshot.context} model={model} />}
      {model && snapshot && <ModelPicker model={model} snapshot={snapshot} />}
    </div>
    {active && bar.renderChild('conversation.input.activity', { locked: bar.locked, onActiveChange: bar.onActivityChange })}
    <button type="button" className={css.add} aria-label={label} title={label} aria-pressed={expanded}
      onMouseDown={(event) => { event.preventDefault() }} onClick={toggle}>
      <Icon name={expanded ? 'restore-arrows' : 'max-arrows'} size={16} />
    </button>
    <Actions bar={bar} snapshot={snapshot} />
  </div>
}
