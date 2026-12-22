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
import { Segments } from './Picker.tsx'
import type { ComposerModel, Snapshot, composerLayout } from '@openatelier/chat-composer-model'
import { usePopup } from './popup.ts'
import { Switches } from './Switches.tsx'

const TOOL_SIZE = 15
const STOP_SIZE = 12

function Attach({ bar }: { bar: ComposerBarViewProps }) {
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
  return <div ref={anchor} className={css.anchor}>
    <button type="button" className={css.add} disabled={bar.locked || !picker.enabled} aria-label={t('attach')}
      title={t('attach')} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open) }}>
      <Icon name="lucide/plus" size={TOOL_SIZE} />
    </button>
    <input hidden multiple type="file" ref={bar.fileInputRef} accept={picker.accept} disabled={!picker.enabled} onChange={picker.onChange} />
    <input hidden multiple type="file" ref={images} accept={picker.accept ?? 'image/*'} disabled={!picker.enabled} onChange={picker.onChange} />
    {open && <MenuSurface role="menu" className={[css.popover, css.attachMenu].join(' ')}>
      <button className={css.attachItem} role="menuitem" type="button" onClick={() => { pick(images.current) }}>{t('images')}</button>
      <button className={css.attachItem} role="menuitem" type="button" onClick={() => { pick(bar.fileInputRef.current) }}>{t('files')}</button>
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
 * @param props - DSH controls and the model's width decision.
 * @returns the toolbar.
 */
export function Tools({ bar, model, snapshot, layout }: {
  bar: ComposerBarViewProps
  model: ComposerModel | undefined
  snapshot: Snapshot | undefined
  layout: ReturnType<typeof composerLayout>
}) {
  const t = useWords()
  const active = bar.hasInput && bar.sessionId !== undefined
  return <div className={css.toolbar} data-compact={layout.isCompact ? '' : undefined}
    data-changing-directory={snapshot?.isChangingDirectory ? '' : undefined}>
    {bar.typingElsewhere && <span data-composer-typing-elsewhere="" role="status">{bar.t('input.typingElsewhere')}</span>}
    <div className={css.controls} hidden={bar.activity || bar.typingElsewhere}>
      <Attach bar={bar} />
      {model && snapshot && <Segments model={model} snapshot={snapshot} layout={layout} />}
      {model && snapshot && <ModePicker snapshot={snapshot} model={model} showName={layout.showModeName} />}
      {model && snapshot && <PlanningMark model={model} snapshot={snapshot} showName={layout.showModeName} />}
      {active && bar.renderChild('conversation.input.plan', { locked: bar.locked })}
      {active && bar.renderChild('conversation.input.left', {})}
      {active && bar.renderChild('conversation.input.right', {})}
      {model && snapshot && snapshot.switches.length > 0
        ? <Switches snapshot={snapshot} model={model} showName={layout.showAdvancedName} />
        : <span title={t('unavailable')} className={css.advanced}>
          <Icon name="lucide/sliders-horizontal" size={TOOL_SIZE} />{layout.showAdvancedName && t('advanced')}
        </span>}
    </div>
    {active && bar.renderChild('conversation.input.activity', { locked: bar.locked, onActiveChange: bar.onActivityChange })}
    {model && snapshot?.context && <ContextRing usage={snapshot.context} model={model} />}
    <Actions bar={bar} />
  </div>
}
