/** The composer of a canvas conversation card: the 'conversation.composer.bar.view' entry. */
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { formatHint } from './hint.ts'
import type { ReactNode } from 'react'
import { DraftEditor, InputBarView, type ComposerBarViewProps, type InputNotice } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CHAT_BEGINNING_SLOT } from '@openatelier/component-chat/client/service'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { FixedPlace, Greeting, LocationStrip, QuickStarts } from './Location.tsx'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { HandoverStrip } from './Handover.tsx'
import { Tools } from './Tools.tsx'
import type { ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { ComposerHostContext, type ComposerHost } from './host.ts'
import { tellOfTaker, useWords } from './locales.ts'
import css from './Composer.module.css'

/**
 * Draw the card's composer where an embedded card shows the conversation, and DSH's default view everywhere else:
 * the entry is global, so an occurrence without a card's {@link ComposerHostContext} keeps DSH's own look.
 * @param props - the bar's values, handlers and element references, and the slot on the strip of an empty conversation.
 * @returns the composer.
 */
export function ComposerView({ renderSlot, shortcuts, ...props }:
  { readonly shortcuts: Shortcuts } & ComposerBarViewProps & PropsRenderSlots<'oa.chat.beginning'>): ReactNode {
  const host = useContext(ComposerHostContext)
  if (host === undefined || props.occurrence !== 'embedded') return <InputBarView {...props} />
  return <CardComposer shortcuts={shortcuts} host={host} bar={props} beginnings={renderSlot(CHAT_BEGINNING_SLOT, {})} />
}

/**
 * Hold a model of this card's composer while the view is mounted: one per Session binding and surface instance, released
 * with the view (the registry keeps what the binding shares).
 * @param host - the card's composer share.
 * @returns the model, absent until the first commit has opened it.
 */
export function useComposerModel(host: ComposerHost): ComposerModel | undefined {
  const [model, setModel] = useState<ComposerModel>()
  // Before anything is painted: a conversation nobody can talk in never shows its composer for a moment.
  useLayoutEffect(() => {
    const opened = host.composers.open(host.binding, host.instance)
    setModel(opened)
    return () => {
      setModel(undefined)
      opened.dispose()
    }
  }, [host.composers, host.binding, host.instance])
  return model
}

/**
 * Follow a model's snapshot.
 * @param model - the composer model, or nothing while it opens.
 * @returns the current snapshot.
 */
export function useSnapshot(model: ComposerModel | undefined): Snapshot | undefined {
  const subscribe = useCallback((listener: () => void) => model?.subscribe(listener) ?? (() => {}), [model])
  const read = useCallback(() => model?.getSnapshot(), [model])
  return useSyncExternalStore(subscribe, read)
}

function CardComposer({ host, bar, beginnings, shortcuts }: {
  readonly shortcuts: Shortcuts
  readonly host: ComposerHost
  readonly bar: ComposerBarViewProps
  readonly beginnings: ReactNode
}): ReactNode {
  const t = useWords()
  const [expanded, setExpanded] = useState(false)
  const toggleEditor = useCallback(() => { setExpanded(value => !value) }, [])
  const model = useComposerModel(host)
  const snapshot = useSnapshot(model)
  const collapse = snapshot?.phase === 'awaiting' || bar.draft.phase === 'sending' || bar.draft.phase === 'submitting'
  useLayoutEffect(() => {
    if (!expanded) return
    if (collapse) {
      setExpanded(false)
      return
    }
    const card = bar.cardRef.current
    const win = card?.ownerDocument.defaultView
    if (!card || !win) return
    const escape = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-oa-forge-picker]')) return
      if (event.key !== 'Escape' || event.isComposing || !event.composedPath().includes(card)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setExpanded(false)
    }
    win.addEventListener('keydown', escape, true)
    return () => {
      win.removeEventListener('keydown', escape, true)
    }
  }, [expanded, collapse, bar.cardRef])
  const hint = snapshot?.hint
  // Nothing joins the turn of one that is about to be left.
  const isJoining = snapshot?.phase === 'running' && snapshot.staged === null
  const key = isJoining ? 'running' : hint?.placeholder
  const placeholder = key && !bar.locked ? t(key) : bar.draft.placeholderText
  const failure = snapshot?.error
  const handover = snapshot?.handover ?? undefined
  // While the menu is open, its foot says who goes on.
  const strip = snapshot?.picker == null && handover?.phase !== 'leaving' ? handover : undefined
  // Another card may have brought the agent back meanwhile, and then this card's failed try says nothing any more.
  const isStillAway = failure?.kind === 'refresh' && snapshot?.clis.some(({ problem }) => problem !== undefined) === true
  return (
    <div
      className={[V1_TOKENS_CLASS, css.composer].join(' ')}
      data-oa-composer=""
      data-expanded={expanded || undefined}
      data-oa-composer-instance={host.instance}
      data-oa-composer-ready={snapshot?.readiness}
      data-phase={snapshot?.phase}
    >
      {bar.notice && <Notice key={bar.notice.seq} notice={bar.notice} dismiss={bar.dismissNotice} />}
      {!expanded && snapshot?.phase === 'draft' && <Greeting />}
      <div className={css.tray} data-filled={snapshot?.phase === 'draft' || strip !== undefined ? '' : undefined}>
        {strip && model && <HandoverStrip handover={strip} model={model} />}
        {snapshot?.phase === 'draft' && model && <LocationStrip model={model} host={host} location={snapshot.location} workspace={bar.workspace}
          beginnings={beginnings} />}
        <div ref={bar.cardRef} className={css.surface} tabIndex={-1} data-composer-card="" data-session-drop-instance={host.instance}
          data-typing-elsewhere={bar.typingElsewhere ? '' : undefined}
          onClick={bar.workspaceTrigger ? bar.onRequestWorkspace : undefined} onMouseDown={bar.onCardMouseDown}>
          {bar.sessionId !== undefined && <div className={css.overlay} data-composer-overlay="">
            {bar.renderChild('conversation.input.overlay', {})}
          </div>}
          {bar.accessory}
          <Attachments bar={bar} host={host} />
          <SessionReferences bar={bar} host={host} />
          <DraftEditor {...bar.draft} classNames={css} placeholderText={placeholder} />
          <Tools bar={bar} model={model} snapshot={snapshot} expanded={expanded} toggle={toggleEditor} />
        </div>
      </div>
      {snapshot?.isChangingDirectory && <div role="status" className={css.below}><span>{t('changingDirectory')}</span></div>}
      {failure && (failure.kind === 'mode' || isStillAway) && <div role="alert" className={css.notice}>{failure.message}</div>}
      {snapshot && snapshot.phase !== 'draft' && <div className={css.below}>
        <FixedPlace location={snapshot.location} />
        {hint && <span className={css.hint}>{hint.parts.map(({ key: chord, action }) => {
          const words = action === 'queueFor' && handover !== undefined ? tellOfTaker(action, handover, t) : t(action)
          return formatHint(chord, words, shortcuts)
        }).join(' · ')}</span>}
      </div>}
      {!expanded && model && snapshot && <QuickStarts snapshot={snapshot} model={model} />}
    </div>
  )
}

/** Long enough to read a sentence and look back at the draft. */
const NOTICE_MS = 6000

/** What was done or went wrong, above the draft, until it was read or put away. */
function Notice({ notice, dismiss }: { readonly notice: InputNotice; readonly dismiss: () => void }) {
  const t = useWords()
  const { level, text, until } = notice
  const hasToBeSeen = until === 'seen'
  const done = useEffectEvent(dismiss)
  useEffect(() => {
    if (hasToBeSeen) return
    const timer = setTimeout(done, NOTICE_MS)
    return () => { clearTimeout(timer) }
  }, [hasToBeSeen])
  return <div role={level === 'error' ? 'alert' : 'status'} className={css.notice} onClick={hasToBeSeen ? undefined : dismiss}>
    <span className={css.noticeText}>{text}</span>
    {hasToBeSeen && <button type="button" className={css.closeNotice} aria-label={t('closeNotice')} title={t('closeNotice')} onClick={dismiss}>
      <Icon name="lucide/x" size={12} />
    </button>}
  </div>
}

function Attachments({ bar, host }: { bar: ComposerBarViewProps; host: ComposerHost }) {
  const t = useWords()
  const { uploads, attachments, onRemoveAttachment } = bar.attachments
  const chips: ReactNode[] = []
  const files = attachments.filter(({ id }) => {
    const receipt = uploads[id]
    if (receipt?.status !== 'ready') return true
    const item = host.forge.lookup(receipt.receiptId)
    if (!item) return true
    const project = item.projectPath ?? new URL(item.url).pathname.split('/').slice(1, 3).join('/')
    const kind = t(item.type === 'forge_issue' ? 'issue' : 'changeRequest')
    const title = `${kind} · ${project}#${String(item.number)} ${item.title}`
    chips.push(<div className={[css.reference, css.forge].join(' ')} key={id} data-oa-forge={item.url} title={title}>
      <Icon name="lucide/git-fork" size={13} />
      <span className={css.referenceKind}>{kind}</span>
      <span className={css.referenceName}>{project}#{item.number} {item.title}</span>
      <button type="button" className={css.removeReference} aria-label={t('removeReference')} disabled={!bar.draft.editable}
        onClick={() => { onRemoveAttachment(id) }}><Icon name="lucide/x" size={12} /></button>
    </div>)
    return false
  })
  return <>
    {bar.renderChild('conversation.input.attachments', { ...bar.attachments, attachments: files })}
    {chips.length > 0 && <div className={css.references}>{chips}</div>}
  </>
}

function SessionReferences({ bar, host }: { bar: ComposerBarViewProps; host: ComposerHost }) {
  const t = useWords()
  const references = bar.references
  const items = references?.items.filter(item => item.appearance === 'session')
  if (!items?.length || !references) return null
  return <div className={css.references}>
    {items.map(item => <div key={item.occurrenceId} className={css.reference} data-oa-session-reference="">
      <button type="button" title={item.label} onClick={() => { host.openReference(item.ref) }}>
        <Icon name="lucide/message-square" size={12} />
        <span className={css.referenceName}>{item.label}</span>
        <span className={css.referenceKind}>{t('reference')}</span>
      </button>
      <button type="button" className={css.removeReference} aria-label={t('removeReference')}
        disabled={!bar.draft.editable} onClick={() => { references.remove(item) }}>
        <Icon name="lucide/x" size={12} />
      </button>
    </div>)}
  </div>
}
