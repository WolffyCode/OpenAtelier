/**
 * The bar at the bottom centre and the confirmation (G3, S11 1.8, S6 §4): drawn from {@link ToastModel} and
 * {@link ConfirmModel} only. The bar's countdown ring runs in CSS and stands still while the pointer is on the bar;
 * the confirmation grows from its anchor, keeps the keyboard on Cancel at first, and answers no on Escape or a click
 * outside it.
 * @module
 */
import {
  useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShellLocaleKey } from './locales.ts'
import { placeConfirm, type ConfirmModel, type ConfirmPlace, type OpenQuestion, type ShownToast, type ToastModel } from './overlay-models.ts'
import css from './Overlays.module.css'

/** What the frame hands the overlays. */
export interface OverlaysProps {
  readonly toasts: ToastModel
  readonly confirm: ConfirmModel
  readonly t: Translate<ShellLocaleKey>
}

/** The circumference of the countdown ring's circle, radius 8 in its 20-unit box. */
const RING_LENGTH = 2 * Math.PI * 8

/** expui general/locked, the hint for what does nothing here. */
function LockIcon() {
  return <svg className={css.icon} viewBox='0 0 16 16' aria-hidden='true'>
    <path
      fillRule='evenodd'
      clipRule='evenodd'
      fill='currentColor'
      d='M5 5C5 3.34315 6.34315 2 8 2C9.65685 2 11 3.34315 11 5V6C12.1046 6 13 6.89543 13 8V12C13 13.1046 12.1046 14 11 14H5C3.89543 14 3 13.1046 3 12V8C3 6.89543 3.89543 6 5 6V5ZM10 5V6H6V5C6 3.89543 6.89543 3 8 3C9.10457 3 10 3.89543 10 5ZM5 7C4.44772 7 4 7.44772 4 8V12C4 12.5523 4.44772 13 5 13H11C11.5523 13 12 12.5523 12 12V8C12 7.44772 11.5523 7 11 7H5ZM8 8.5C7.72386 8.5 7.5 8.72386 7.5 9V11C7.5 11.2761 7.72386 11.5 8 11.5C8.27614 11.5 8.5 11.2761 8.5 11V9C8.5 8.72386 8.27614 8.5 8 8.5Z'
    />
  </svg>
}

/** expui status/warning in the attention amber. */
function WarningIcon() {
  return <svg className={css.icon} viewBox='0 0 16 16' aria-hidden='true'>
    <path
      fillRule='evenodd'
      clipRule='evenodd'
      className={css.warningFill}
      d='M1.27603 10.8634L6.3028 1.98903C7.04977 0.670323 8.94893 0.670326 9.69589 1.98903L14.7227 10.8634C15.516 12.2639 14.5047 14 12.8956 14H3.10308C1.494 14 0.482737 12.2639 1.27603 10.8634Z'
    />
    <path className={css.warningMark} d='M9 5C9 4.44772 8.55228 4 8 4C7.44772 4 7 4.44772 7 5V7.5C7 8.05229 7.44772 8.5 8 8.5C8.55229 8.5 9 8.05228 9 7.5L9 5Z' />
    <path className={css.warningMark} d='M8 12C8.55228 12 9 11.5523 9 11C9 10.4477 8.55228 10 8 10C7.44772 10 7 10.4477 7 11C7 11.5523 7.44772 12 8 12Z' />
  </svg>
}

/** expui general/close. */
function CloseIcon() {
  return <svg className={css.closeIcon} viewBox='0 0 16 16' aria-hidden='true'>
    <path d='M3.5 12.5L12.5 3.5M12.5 12.5L3.5 3.5' stroke='currentColor' strokeLinecap='round' fill='none' />
  </svg>
}

/**
 * The countdown ring: what is left of the bar's time, running down while the pointer is away.
 * @param props - the bar shown.
 * @returns the ring.
 */
function UndoRing({ toast }: { readonly toast: ShownToast }) {
  const leftShare = toast.request.ms === 0 ? 0 : toast.leftMs / toast.request.ms
  const style = {
    '--oa-ring-from': String(RING_LENGTH * (1 - leftShare)),
    '--oa-ring-to': String(RING_LENGTH),
    '--oa-ring-ms': `${String(toast.leftMs)}ms`,
  } as CSSProperties
  // A new key at every hold and release starts the ring again from what is left.
  return <svg key={toast.at} className={css.ring} viewBox='0 0 20 20' aria-hidden='true' style={style}>
    <circle cx='10' cy='10' r='8' />
    <circle
      className={toast.held ? css.ringLeftHeld : css.ringLeft}
      cx='10'
      cy='10'
      r='8'
      strokeDasharray={String(RING_LENGTH)}
      transform='rotate(-90 10 10)'
    />
  </svg>
}

/**
 * The one bar at the bottom centre.
 * @param props - the models and the copy.
 * @returns the undo bar or the hint; nothing while none shows.
 */
export function ToastBar({ toasts, t }: Pick<OverlaysProps, 'toasts' | 't'>) {
  const toast = useSyncExternalStore(toasts.shown.subscribe, toasts.shown.getSnapshot)
  if (toast === undefined) return null
  const { seq, request } = toast
  const hold = (isHeld: boolean) => () => { toasts.hold(seq, isHeld) }
  if (request.kind === 'hint') {
    return <div key={seq} className={css.hint} role='status' data-oa-toast='hint' onPointerEnter={hold(true)} onPointerLeave={hold(false)}>
      {request.icon === 'warning' ? <WarningIcon /> : <LockIcon />}
      <span>{request.text}</span>
      {request.detail !== undefined && <>
        <span className={css.separator} aria-hidden='true' />
        <span className={css.detail}>{request.detail}</span>
      </>}
    </div>
  }
  return <div key={seq} className={css.undo} role='status' data-oa-toast='undo' onPointerEnter={hold(true)} onPointerLeave={hold(false)}>
    <UndoRing toast={toast} />
    <span>{request.text}</span>
    <button type='button' className={css.undoButton} title={request.undoTitle} onClick={() => { toasts.undo(seq) }}>
      {t('toast.undo')}
    </button>
    <button type='button' className={css.closeButton} aria-label={t('toast.close')} onClick={() => { toasts.dismiss(seq) }}>
      <CloseIcon />
    </button>
  </div>
}

/**
 * Keep Tab among the confirmation's own buttons.
 * @param event - the key pressed in the confirmation.
 */
function keepTabInside(event: ReactKeyboardEvent<HTMLDivElement>): void {
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  const step = event.shiftKey ? -1 : 1
  const next = buttons[(index + step + buttons.length) % buttons.length]
  event.preventDefault()
  next?.focus()
}

/**
 * One open question.
 * @param props - the question, the model and the copy.
 * @returns the backdrop and the confirmation.
 */
function Question({ question, confirm, t }: { readonly question: OpenQuestion } & Pick<OverlaysProps, 'confirm' | 't'>) {
  const { request } = question
  const box = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [place, setPlace] = useState<ConfirmPlace | undefined>(undefined)
  useLayoutEffect(() => {
    const element = box.current
    /* v8 ignore next -- the effect runs after the box mounted */
    if (element === null) return
    const view = element.ownerDocument.defaultView
    const size = { width: element.offsetWidth, height: element.offsetHeight }
    setPlace(placeConfirm(request.anchor, request.align, size, { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 }))
  }, [request])
  const isPlaced = place !== undefined
  useLayoutEffect(() => {
    // A box still hidden for measuring cannot take focus: the keyboard goes to Cancel once it shows.
    if (isPlaced) cancel.current?.focus()
  }, [isPlaced])
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      // The question is the top layer: Escape answers it and goes no further.
      event.preventDefault()
      event.stopPropagation()
      confirm.answer(false)
      return
    }
    if (event.key === 'Tab') keepTabInside(event)
  }
  const style: CSSProperties = {
    width: request.width,
    left: place?.left ?? 0,
    top: place?.top ?? 0,
    visibility: place === undefined ? 'hidden' : 'visible',
  }
  const titleId = `oa-confirm-${String(question.seq)}`
  return <>
    <div className={css.backdrop} data-oa-confirm-backdrop='' onPointerDown={() => { confirm.answer(false) }} />
    <div
      ref={box}
      className={css.confirm}
      style={style}
      role='alertdialog'
      aria-modal='true'
      aria-labelledby={titleId}
      data-oa-confirm=''
      onKeyDown={onKeyDown}
    >
      <h4 id={titleId} className={css.title}>{request.warning === true && <WarningIcon />}{request.title}</h4>
      {request.body !== undefined && <p className={css.body}>{request.body}</p>}
      {request.items !== undefined && request.items.length > 0 && <div className={css.items}>
        {request.itemsTitle !== undefined && <div className={css.itemsTitle}>{request.itemsTitle}</div>}
        {request.items.map((item, index) => <div key={index} className={css.item}>
          {item.icon !== undefined && <span className={css.itemIcon}>{item.icon}</span>}
          <span className={css.itemName}>
            <span>{item.label}</span>
            {item.where !== undefined && <small>{item.where}</small>}
          </span>
          <span className={css.itemState}>
            <span className={item.tone === 'attention' ? css.attention : css.muted}>{item.state}</span>
            {item.after !== undefined && <small>{item.after}</small>}
          </span>
        </div>)}
      </div>}
      {request.note !== undefined && <p className={css.note}>{request.note}</p>}
      <div className={css.buttons}>
        <button ref={cancel} type='button' className={css.button} onClick={() => { confirm.answer(false) }}>{t('confirm.cancel')}</button>
        <button
          type='button'
          className={request.danger ? `${css.button} ${css.danger}` : `${css.button} ${css.primary}`}
          onClick={() => { confirm.answer(true) }}
        >{request.confirmLabel}</button>
      </div>
    </div>
  </>
}

/**
 * The confirmation, while a question is open.
 * @param props - the model and the copy.
 * @returns the open question; nothing otherwise.
 */
export function ConfirmDialog({ confirm, t }: Pick<OverlaysProps, 'confirm' | 't'>) {
  const question = useSyncExternalStore(confirm.open.subscribe, confirm.open.getSnapshot)
  if (question === undefined) return null
  return <Question key={question.seq} question={question} confirm={confirm} t={t} />
}
