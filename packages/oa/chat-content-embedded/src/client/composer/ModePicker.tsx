/** Approval presets and explicit acknowledgement before a privileged preset takes effect. */
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ComposerModel, Mode, Snapshot } from '@openatelier/chat-composer-model'
import { usePopup } from './popup.ts'
import { useWords } from './locales.ts'
import css from './Mode.module.css'
import shared from './Composer.module.css'

function nameOf(mode: Mode, t: ReturnType<typeof useWords>) {
  if (mode.label === 'read-only') return t('readOnly')
  if (mode.label === 'workspace-write') return t('workspaceWrite')
  if (mode.label === 'danger-full-access') return t('fullAccess')
  return mode.label
}

function Confirm({ mode, finish }: { mode: Mode; finish: (ok: boolean) => void }) {
  const t = useWords()
  const ref = useRef<HTMLDialogElement>(null)
  const accept = useRef<HTMLButtonElement>(null)
  const title = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    accept.current?.focus()
    return () => { dialog?.close() }
  }, [])
  return <dialog className={css.dialog} ref={ref} role="dialog" aria-modal="true" aria-labelledby={title}
    onCancel={() => { finish(false) }}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      finish(false)
    }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) finish(false)
    }}>
    <h2 id={title}>{t('title', { name: nameOf(mode, t) })}</h2>
    {mode.detail && <p>{mode.detail}</p>}
    <div className={css.actions}>
      <button type="button" onClick={() => { finish(false) }}>{t('cancel')}</button>
      <button type="button" className={css.accept} ref={accept} onClick={() => { finish(true) }}>{t('change')}</button>
    </div>
  </dialog>
}

/**
 * Display the mode reported by the model, keeping the menu and confirmation private to this card.
 * @param props - preset catalog and the current width decision.
 * @returns the available mode control.
 */
export function ModePicker({ snapshot, model, showName }: { snapshot: Snapshot; model: ComposerModel; showName: boolean }) {
  const t = useWords()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Mode>()
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, open, () => { setOpen(false) })
  const current = snapshot.chosen?.mode
  function choose(item: Mode) {
    setOpen(false)
    if (item.isSelected) return
    if (item.dangerous || item.requiresConfirmation) setPending(item)
    else model.selectMode(item.id)
  }
  const finish = useCallback((confirmed: boolean) => {
    setPending(undefined)
    if (!confirmed || !pending) return
    const same = snapshot.modes.find(item => item.id === pending.id)
    if (same?.detail === pending.detail && same?.label === pending.label) model.selectMode(pending.id, true)
  }, [model, pending, snapshot.modes])
  if (!current) return null
  return <div className={shared.anchor} ref={root}>
    <button type="button" className={css.mode} data-mode="" data-danger={current.dangerous} aria-label={t('mode') + ' ' + nameOf(current, t)}
      disabled={!snapshot.canConfigure || snapshot.isSaving} aria-expanded={open} title={snapshot.canConfigure ? nameOf(current, t) : t('locked')}
      onClick={() => { setOpen(!open) }}>
      <Icon name={current.dangerous ? 'lucide/shield-alert' : 'lucide/shield'} size={14} />
      {showName && nameOf(current, t)}
    </button>
    {open && <MenuSurface role="menu" className={[shared.popover, css.options].join(' ')}>
      {snapshot.modes.map(item => <button type="button" className={css.option} role="menuitem" key={item.id} title={item.detail}
        data-danger={item.dangerous} aria-current={item.isSelected} onClick={() => { choose(item) }}>{nameOf(item, t)}</button>)}
    </MenuSurface>}
    {pending && <Confirm mode={pending} finish={finish} />}
  </div>
}
