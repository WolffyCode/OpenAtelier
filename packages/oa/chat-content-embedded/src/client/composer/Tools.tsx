/** Controls that operate on the resident DSH editor. */
import { useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useWords } from './locales.ts'
import css from './Composer.module.css'
import { ModePicker } from './ModePicker.tsx'
import { PlanningMark } from './PlanningMark.tsx'
import { ContextRing } from './ContextRing.tsx'
import { ModelPicker } from './Picker.tsx'
import type { ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { usePopup } from './popup.ts'

const TOOL_SIZE = 16
const STOP_SIZE = 11

function Attach({ bar, snapshot, model }: {
  bar: ComposerBarViewProps
  snapshot: Snapshot | undefined
  model: ComposerModel | undefined
}) {
  const t = useWords()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const images = useRef<HTMLInputElement>(null)
  usePopup(anchor, open, () => { setOpen(false) })
  function pick(input: HTMLInputElement | null) {
    setOpen(false)
    input?.click()
  }
  const picker = bar.filePicker
  const plan = snapshot?.switches.find(item => item.category === 'planning' && item.type === 'boolean')
  return <div ref={anchor} className={css.anchor}>
    <button type="button" className={css.add} disabled={bar.locked || (!picker.enabled && !plan)} aria-label={t('attach')}
      title={t('attach')} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open) }}>
      <Icon name="lucide/plus" size={TOOL_SIZE} />
    </button>
    <input hidden multiple type="file" ref={bar.fileInputRef} accept={picker.accept} disabled={!picker.enabled} onChange={picker.onChange} />
    <input hidden multiple type="file" ref={images} accept={picker.accept ?? 'image/*'} disabled={!picker.enabled} onChange={picker.onChange} />
    {open && <MenuSurface role="menu" className={[css.popover, css.attachMenu].join(' ')}>
      <button className={css.attachItem} disabled={!picker.enabled} role="menuitem" type="button" onClick={() => { pick(images.current) }}><svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" strokeWidth="1.8" fill="none" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3-3q-1.5-1.5-3 0l-9 9" />
      </svg>{t('images')}</button>
      <button className={css.attachItem} disabled={!picker.enabled} role="menuitem" type="button" onClick={() => { pick(bar.fileInputRef.current) }}><Icon name="lucide/file-text" size={15} />{t('files')}</button>
      {plan && model && <button type="button" className={css.attachItem} role="menuitemcheckbox" aria-checked={plan.currentValue === true}
        disabled={snapshot?.isSaving || snapshot?.isChangingDirectory} onClick={() => {
          model.setSwitch(plan.id, plan.currentValue !== true)
          setOpen(false)
        }}><Icon name="lucide/square-check" size={15} />{t('planMode')}</button>}
    </MenuSurface>}
  </div>
}

function Actions({ bar }: { bar: ComposerBarViewProps }) {
  const { primary } = bar
  return <>
    {bar.showsInterrupt && <button type="button" className={css.send} data-action="stop" aria-label={bar.t('input.stop')}
      onMouseDown={bar.keepFocus} onClick={bar.stop} disabled={!bar.stop}>
      <Icon name="lucide/square" size={STOP_SIZE} />
    </button>}
    {primary && <button type="button" className={css.send} data-action={primary.kind} title={primary.label}
      aria-label={primary.label} aria-busy={primary.kind === 'sending'} disabled={primary.disabled}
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
export function Tools({ bar, model, snapshot }: {
  bar: ComposerBarViewProps
  model: ComposerModel | undefined
  snapshot: Snapshot | undefined
}) {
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
    <Actions bar={bar} />
  </div>
}
