/** Shared approval presentation; each caller retains its decision policy and answer channel. */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button, Checkbox, DiffBlock, MarkdownText, Modal, StateDot, Tooltip, type DiffBlockLabels, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ApprovalLocation } from './contract/slots.ts'
import css from './ApprovalPanel.module.css'
import { ApprovalWarning } from './ApprovalWarning.tsx'

type Translate = FactoryComponentPropsOf<'conversation.approval.card'>['t']

function markdownLabelsOf(t: Translate): MarkdownLabels {
  const toolbarLabels = { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') }
  return { code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels }, footnotes: t('markdown.footnotes') }
}

/** Lines of a change drawn at once; the middle of a longer one opens when asked for, and says how much it holds. */
const CHANGES_MAX_LINES = 200

function diffLabelsOf(t: Translate): DiffBlockLabels {
  return {
    codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'), copy: t('copy'), copied: t('copied'),
    collapse: t('collapse'), collapseAria: t('diff.collapseAria'), expandAria: count => t('diff.expandAria', { count }),
    expand: count => t('diff.expandRest', { count }),
  }
}

/**
 * Render one decision with caller-owned actions and an optional remember toggle.
 * @param props Request identity, copy, actions and correlated detail.
 * @returns The shared approval card, reset for each request.
 */
export function ApprovalCard(props: FactoryComponentPropsOf<'conversation.approval.card'>) {
  return <ApprovalFlow key={props.requestKey} {...props} />
}

function ApprovalFlow(props: FactoryComponentPropsOf<'conversation.approval.card'>) {
  const { requestKey, title, description, caution, command, location, changes, document: markdown, subject, warning } = props
  const { choices, noteLabel, rejectOnly = false, allowLabel, canAnswer, onAllow, onReject, remember, waitingAfter = 0, t } = props
  const detail = props.callId === undefined ? null : props.renderSlot('conversation.approval.detail', { callId: props.callId })
  const diffLabels = useMemo(() => diffLabelsOf(t), [t])
  const markdownLabels = useMemo(() => markdownLabelsOf(t), [t])
  const Portal = props.useDocumentPortal()
  const [answered, setAnswered] = useState(false)
  const [remembered, setRemembered] = useState(false)
  const [choiceId, setChoiceId] = useState((choices?.find(choice => choice.isPreselected) ?? choices?.[0])?.id)
  const [note, setNote] = useState('')
  const [isNoting, setNoting] = useState(false)
  const startNote = useCallback(() => { setNoting(true) }, [])
  const [isDocumentOpen, setDocumentOpen] = useState(false)
  const { ref: documentRef, isCut: isDocumentCut } = useCutOff()
  const offersDocument = isDocumentCut || (markdown !== undefined && props.onOpenDocument !== undefined)
  const openDocument = useCallback(() => {
    if (props.onOpenDocument) props.onOpenDocument()
    else setDocumentOpen(true)
  }, [props.onOpenDocument])
  const closeDocument = useCallback(() => { setDocumentOpen(false) }, [])
  const { boxRef: bodyRef, textRef: cautionRef, isRead: isCautionRead } = useReadToEnd()
  const isAllowable = !rejectOnly && (caution === undefined || isCautionRead)
  const isMostCautious = choiceId === choices?.[0]?.id
  const chosen = choices?.find(choice => choice.id === choiceId)
  const [isConfirming, setConfirming] = useState(false)
  const hasChoice = choices !== undefined && choices.length > 1 && !rejectOnly
  const waiting = useRef(false)
  const active = useRef(true)
  const composing = useRef(false)
  const compositionEnded = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const allowChosen = useCallback(() => onAllow(choiceId), [choiceId, onAllow])
  const rejectWithNote = useCallback(() => onReject(note.trim() === '' ? undefined : note.trim()), [note, onReject])
  const currentAllow = remembered && remember !== undefined ? remember.onAllow : allowChosen
  const currentReject = remembered && remember !== undefined ? remember.onReject : rejectWithNote
  const answer = useCallback((send: () => Promise<void>): void => {
    if (waiting.current || !canAnswer()) return
    waiting.current = true
    setAnswered(true)
    void send().catch(() => {
      if (!active.current || !canAnswer()) return
      waiting.current = false
      setAnswered(false)
    })
  }, [canAnswer])
  const needsConfirmation = chosen?.confirmation !== undefined
  const answerAllow = useCallback(() => {
    if (needsConfirmation) setConfirming(true)
    else answer(currentAllow)
  }, [answer, currentAllow, needsConfirmation])
  const closeConfirmation = useCallback(() => { setConfirming(false) }, [])
  const confirm = useCallback(() => {
    setConfirming(false)
    answer(currentAllow)
  }, [answer, currentAllow])
  const keydown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const element = event.target as Element
    if (event.defaultPrevented || !event.currentTarget.contains(document.activeElement)
      || element.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !== null) return
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    // What needs a caution takes the button itself, not a key pressed anywhere on the card.
    if (event.key === 'Enter' && (rejectOnly || caution !== undefined)) return
    if (event.key === 'Enter' && element.closest('button, a[href], [role="button"]') !== null) return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    // oxlint-disable-next-line typescript/no-deprecated -- IME 229 covers engines without isComposing.
    if (event.repeat || composing.current || compositionEnded.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') answerAllow()
    else answer(currentReject)
  }
  const answerReject = useCallback(() => { answer(currentReject) }, [answer, currentReject])
  return (
    <div className={css.root} data-approval-key={requestKey} aria-busy={answered}
      onKeyDown={keydown}
      onKeyUpCapture={() => { compositionEnded.current = false }}
      onCompositionStartCapture={() => { composing.current = true }}
      onCompositionEndCapture={() => { composing.current = false; compositionEnded.current = true }}>
      <div className={[css.card, subject !== undefined && css.withSubject, remember !== undefined && css.withRemember].filter(Boolean).join(' ')}>
        <div className={css.strip}><StateDot state={answered ? 'ongoing' : 'idle'} className={css.dot} />{t('waiting')}
          {waitingAfter > 0 && <span className={css.more} data-approval-more="">{t('more', { count: waitingAfter })}</span>}
        </div>
        <div
          ref={bodyRef}
          className={[css.body, (markdown !== undefined || caution !== undefined) && css.tall, caution !== undefined && css.cautioned].filter(Boolean).join(' ')}
          data-approval-scroll=""
          tabIndex={0}
          role="group"
          aria-label={t('detail.aria')}
        >
          {subject !== undefined && <div className={css.subject}>
            {subject.icon !== undefined && <img src={subject.icon} alt="" width={40} height={40} draggable={false} />}
            <strong>{subject.name}</strong>
          </div>}
          <div className={css.heading} data-opens-document={offersDocument ? '' : undefined}
            data-introduces-subject={[command, changes, markdown, caution].every(part => part === undefined) ? undefined : ''}>
            <div className={css.headline}>{title}</div>
            {offersDocument && <Button size="sm" className={css.openDocument} onClick={openDocument}>{t('document.open')}</Button>}
            {warning !== undefined && <ApprovalWarning warning={warning} Portal={Portal} />}
          </div>
          {caution !== undefined && <p ref={cautionRef} className={`${css.description} ${css.caution}`} data-approval-caution="">{caution}</p>}
          {command !== undefined
            && <div className={`${css.command} ${css.commandLine}`} data-approval-command="" tabIndex={0}>{command}</div>}
          {location !== undefined && <LocationLine {...location} />}
          {changes !== undefined && <div className={css.changes} data-approval-changes="" tabIndex={0}>
            <DiffBlock diffs={changes} labels={diffLabels} maxLines={CHANGES_MAX_LINES} compact />
          </div>}
          {markdown !== undefined && <div ref={documentRef} className={css.document} data-approval-document="" tabIndex={0}>
            <MarkdownText text={markdown} labels={markdownLabels} />
          </div>}
          {description !== undefined && <p className={css.description}>{description}</p>}
          {detail !== null && <div className={css.command}>{detail}</div>}
          {chosen?.detail !== undefined && <p className={`${css.description} ${css.meaning}`} data-approval-lets="">{chosen.detail}</p>}
          {chosen?.rule !== undefined && <div className={css.rule} data-approval-rule="">{chosen.rule}</div>}
          {noteLabel !== undefined && !isNoting && <button type="button" className={css.noteHint} disabled={answered}
            onClick={startNote}>{noteLabel}</button>}
          {noteLabel !== undefined && isNoting && <textarea ref={focusNote} className={css.note} rows={1} value={note} disabled={answered}
            placeholder={noteLabel} aria-label={noteLabel} onChange={(event) => { setNote(event.target.value) }} />}
        </div>
        <div className={css.actionRow}>
          {remember !== undefined && (
            <Checkbox
              className={css.remember}
              checked={remembered}
              disabled={answered}
              label={subject === undefined ? t('rememberChoice') : t('rememberChoiceForApp')}
              onChange={setRemembered}
            />
          )}
          {hasChoice && <select className={css.choices} value={choiceId} disabled={answered} aria-label={t('choices.aria')}
            data-approval-choices="" onChange={(event) => { setChoiceId(event.target.value) }}>
            {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>}
          <div className={css.actions}>
            <Button variant="outline" className={css.reject} disabled={answered} onClick={answerReject}>
              {t('reject')}
            </Button>
            {!rejectOnly && <Button variant="primary" disabled={answered || !isAllowable}
              title={isAllowable ? undefined : t('caution.unread')} onClick={answerAllow}>
              {allowLabel ?? t(remember === undefined && isMostCautious ? 'allowOnce' : 'allow')}
            </Button>}
          </div>
        </div>
      </div>
      {chosen?.confirmation !== undefined && <Modal open={isConfirming} onClose={closeConfirmation} tone="warning"
        title={chosen.confirmation.title} closeLabel={t('document.close')}
        footer={<>
          <Button variant="outline" data-modal-autofocus="" onClick={closeConfirmation}>{t('cancel')}</Button>
          <Button variant="primary" onClick={confirm}>{allowLabel ?? t('allow')}</Button>
        </>}>
        <p className={css.description}>{chosen.confirmation.detail}</p>
      </Modal>}
      {markdown !== undefined && <Modal open={isDocumentOpen} onClose={closeDocument} title={title} closeLabel={t('document.close')}
        className={css.documentDialog as string}>
        <div className={css.wholeDocument} data-approval-whole-document="" tabIndex={0}>
          <MarkdownText text={markdown} labels={markdownLabels} />
        </div>
      </Modal>}
    </div>
  )
}

function focusNote(field: HTMLTextAreaElement | null): void {
  field?.focus()
}

/** Whether an element holds more than it shows, kept up as either changes size. */
function useCutOff(): { readonly ref: (element: HTMLElement | null) => (() => void) | undefined; readonly isCut: boolean } {
  const [isCut, setCut] = useState(false)
  const ref = useCallback((element: HTMLElement | null) => {
    if (element === null) return undefined
    const observer = new ResizeObserver(() => { setCut(element.scrollHeight > element.clientHeight + 1) })
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    return () => { observer.disconnect() }
  }, [])
  return { ref, isCut }
}

/** Height at the lower edge of the scrolling part that fades out while more follows (`--dsh-approval-more`). */
const FADED_EDGE = 28

/**
 * Whether the end of a text has been in sight inside the box that scrolls it. Stays so once it has.
 * @returns Refs of the box and the text, and whether it was read.
 */
function useReadToEnd() {
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  const [isRead, setRead] = useState(false)
  useEffect(() => {
    const [box, text] = [boxRef.current, textRef.current]
    if (box === null || text === null || isRead) return undefined
    const check = () => {
      // A card that is not drawn has no height, and shows nothing.
      if (box.offsetHeight === 0) return
      const shown = box.getBoundingClientRect()
      const isAtEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 1
      const faded = isAtEnd ? 0 : FADED_EDGE * shown.height / box.offsetHeight
      if (text.getBoundingClientRect().bottom <= shown.bottom - faded + 1) setRead(true)
    }
    const observer = new ResizeObserver(check)
    observer.observe(box)
    observer.observe(text)
    box.addEventListener('scroll', check, { passive: true })
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', check)
    }
  }, [isRead])
  return { boxRef, textRef, isRead }
}

/** A path on one line: its middle gives way first, the last segment stays, and pointing at it shows it whole. */
function LocationLine({ label, path }: ApprovalLocation) {
  const lastSegmentAt = Math.max(path.lastIndexOf('/', path.length - 2), path.lastIndexOf('\\', path.length - 2), 0)
  return (
    <Tooltip label={`${label} ${path}`} portal>
      <div className={css.location} data-approval-location="" tabIndex={0} aria-label={`${label} ${path}`}>
        <span className={css.locationLabel}>{label}</span>
        <span className={css.locationPath}>
          <span className={css.locationHead}>{path.slice(0, lastSegmentAt)}</span>
          <span className={css.locationTail}>{path.slice(lastSegmentAt)}</span>
        </span>
      </div>
    </Tooltip>
  )
}
