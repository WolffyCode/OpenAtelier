/**
 * The bar at the bottom centre and the confirmation (G3, S11 1.8, S6 §4): drawn from {@link ToastModel} and
 * {@link ConfirmModel} only. The bar's countdown ring runs in CSS and stands still while the pointer is on the bar;
 * the confirmation grows from its anchor, picks no answer for the user when one loses something, and answers no on Escape or a click
 * outside it.
 * @module
 */
import {
  useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { ShellLocaleKey } from './locales.ts'
import { placeConfirm, type ConfirmModel, type ConfirmPlace, type OpenQuestion, type ShownToast, type ToastModel } from './overlay-models.ts'
import type { ConfirmParagraph, ConfirmRequest, ToastRequest } from '../contract.ts'
import css from './Overlays.module.css'

/** What the frame hands the overlays. */
export interface OverlaysProps {
  readonly toasts: ToastModel
  readonly confirm: ConfirmModel
  readonly t: Translate<ShellLocaleKey>
}

/** The circumference of the countdown ring's circle, radius 8 in its 20-unit box. */
const RING_LENGTH = 2 * Math.PI * 8

/** The drawing of each hint icon; a hint without one shows the lock. */
const HINT_ICONS: Record<NonNullable<ToastRequest['icon']>, IconName> = {
  lock: 'general/locked',
  warning: 'status/warning',
  link: 'link-chain',
}

/** The shake's two turns (see `data-oa-nudge` in the styles). */
const NUDGE_TURNS = ['even', 'odd'] as const

/**
 * The countdown ring: what is left of the bar's time, running down while the pointer is away.
 * @param props - the bar shown.
 * @returns the ring.
 */
function UndoRing({ toast, ms, leftMs }: { readonly toast: ShownToast; readonly ms: number; readonly leftMs: number }) {
  const leftShare = ms === 0 ? 0 : leftMs / ms
  const style = {
    '--oa-ring-from': String(RING_LENGTH * (1 - leftShare)),
    '--oa-ring-to': String(RING_LENGTH),
    '--oa-ring-ms': `${String(leftMs)}ms`,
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
  // Two names for one shake, taken in turn, so each nudge plays it again.
  const nudge = toast.nudges === 0 ? undefined : NUDGE_TURNS[toast.nudges % NUDGE_TURNS.length]
  if (request.kind === 'hint') {
    return <div
      key={seq}
      className={css.hint}
      role='status'
      data-oa-toast='hint'
      data-oa-nudge={nudge}
      onPointerEnter={hold(true)}
      onPointerLeave={hold(false)}
    >
      <Icon name={HINT_ICONS[request.icon ?? 'lock']} size={14} className={css.icon} />
      <span>{request.text}</span>
      {request.detail !== undefined && <>
        <span className={css.separator} aria-hidden='true' />
        <span className={css.detail}>{request.detail}</span>
      </>}
    </div>
  }
  return <div
    key={seq}
    className={css.undo}
    role='status'
    data-oa-toast='undo'
    data-oa-nudge={nudge}
    onPointerEnter={hold(true)}
    onPointerLeave={hold(false)}
  >
    {request.ms !== undefined && toast.leftMs !== undefined && <UndoRing toast={toast} ms={request.ms} leftMs={toast.leftMs} />}
    <span>{request.text}</span>
    {/* The bar sits on the window's bottom edge (S6 4b), so its tip goes above it or it would be drawn off the window. */}
    <Tooltip label={request.undoTitle ?? ''} disabled={request.undoTitle === undefined} side='top'>
      <button type='button' className={css.undoButton} onClick={() => { toasts.undo(seq) }}>
        {t('toast.undo')}
      </button>
    </Tooltip>
    <button type='button' className={css.closeButton} aria-label={t('toast.close')} onClick={() => { toasts.dismiss(seq) }}>
      <Icon name='general/close' size={12} />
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
  // From the box itself, before any button has the keyboard, Tab goes to the first button and Shift+Tab to the last.
  const from = index === -1 && event.shiftKey ? 0 : index
  const step = event.shiftKey ? -1 : 1
  const next = buttons[(from + step + buttons.length) % buttons.length]
  event.preventDefault()
  next?.focus()
}

/** The keys the buttons say when nothing is lost; closing, deleting or losing something says neither, so both answers weigh the same. */
const ESCAPE_KEYCAP = 'Esc'
const RETURN_KEYCAP = '↩'

/**
 * One open question.
 * @param props - the question, the model and the copy.
 * @returns the backdrop and the confirmation.
 */
function Question({ question, confirm, t }: { readonly question: OpenQuestion } & Pick<OverlaysProps, 'confirm' | 't'>) {
  const { request } = question
  const isUndecided = request.danger || request.isEven === true
  const box = useRef<HTMLDivElement>(null)
  const yes = useRef<HTMLButtonElement>(null)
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
    // A box still hidden for measuring cannot take focus: the keyboard goes in once it shows, to the box itself when the
    // answer loses something or cannot be taken back, so that neither button is picked, else to the answer (S13, S14 图 08).
    if (!isPlaced) return
    const first = isUndecided ? box : yes
    first.current?.focus()
  }, [isPlaced, isUndecided])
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
  // A width the asker gives holds whatever the content is.
  const fixedWidth = request.width === undefined ? {} : { width: request.width, minWidth: request.width, maxWidth: request.width }
  const style: CSSProperties = {
    ...fixedWidth,
    left: place?.left ?? 0,
    top: place?.top ?? 0,
    visibility: place === undefined ? 'hidden' : 'visible',
  }
  let answerClass = `${css.button} ${css.primary}`
  if (request.danger) answerClass = `${css.button} ${css.danger}`
  else if (isUndecided) answerClass = css.button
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
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <h4 id={titleId} className={css.title}><TitleIcon request={request} />{request.title}</h4>
      {request.figure !== undefined && <div className={css.figure}>{request.figure}</div>}
      {request.body !== undefined && <ConfirmBody body={request.body} />}
      {request.lines !== undefined && request.lines.length > 0 && <div className={css.lines}>
        {request.lines.map((line, index) => <div key={index} className={css.line} data-oa-confirm-line=''>
          <span className={css.lineDot} style={{ '--oa-line-color': line.color } as CSSProperties} aria-hidden='true' />
          {line.text}
        </div>)}
      </div>}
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
          {item.go !== undefined && <button type='button' className={css.itemGo} onClick={() => {
            confirm.answer(false)
            item.go?.run()
          }}>{item.go.label}<Icon name='general/chevronRight' size={12} /></button>}
        </div>)}
      </div>}
      {request.note !== undefined && <p className={css.note}>{request.note}</p>}
      <div className={css.buttons}>
        <button type='button' className={css.button} onClick={() => { confirm.answer(false) }}>
          {t('confirm.cancel')}
          {!isUndecided && <span className={css.key} aria-hidden>{ESCAPE_KEYCAP}</span>}
        </button>
        <button
          ref={yes}
          type='button'
          className={answerClass}
          onClick={() => { confirm.answer(true) }}
        >
          {request.confirmLabel}
          {!isUndecided && <span className={css.key} aria-hidden>{RETURN_KEYCAP}</span>}
        </button>
      </div>
    </div>
  </>
}

/**
 * A confirmation's text under its title: one paragraph, or several whose strong runs stand out (S14 图 08).
 * @param props - the text.
 * @returns the paragraphs.
 */
function ConfirmBody({ body }: { readonly body: string | readonly ConfirmParagraph[] }) {
  if (typeof body === 'string') return <p className={css.body}>{body}</p>
  return <>{body.map((paragraph, index) => <p key={index} className={css.body}>
    {paragraph.map((part, partIndex) => part.isStrong === true
      ? <b key={partIndex} className={css.strong}>{part.text}</b>
      : part.text)}
  </p>)}</>
}

/** Before the title: the amber warning when something unfinished is listed, else the asker's own icon (S13 §6.3, S14 图 08). */
function TitleIcon({ request }: { readonly request: ConfirmRequest }) {
  if (request.warning === true) return <Icon name='status/warning' size={14} className={css.icon} />
  if (request.titleIcon === undefined) return null
  return <span className={css.titleIcon}>{request.titleIcon}</span>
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
