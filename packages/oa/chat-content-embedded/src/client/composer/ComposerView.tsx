/** The composer of a canvas conversation card: the 'conversation.composer.bar.view' entry. */
import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { DraftEditor, InputBarView, type ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { FixedPlace, LocationStrip, QuickStarts } from './Location.tsx'
import { Tools } from './Tools.tsx'
import { composerLayout, type ComposerModel, type Snapshot, type Hint } from '@openatelier/chat-composer-model'
import { ComposerHostContext, type ComposerHost } from './host.ts'
import { useWords } from './locales.ts'
import css from './Composer.module.css'

/**
 * Draw the card's composer where an embedded card shows the conversation, and DSH's default view everywhere else:
 * the entry is global, so an occurrence without a card's {@link ComposerHostContext} keeps DSH's own look.
 * @param props - the bar's values, handlers and element references.
 * @returns the composer.
 */
export function ComposerView(props: ComposerBarViewProps): ReactNode {
  const host = useContext(ComposerHostContext)
  if (host === undefined || props.occurrence !== 'embedded') return <InputBarView {...props} />
  return <CardComposer host={host} bar={props} />
}

/**
 * Hold this card's composer model while the view is mounted: one per Session binding and surface instance, released
 * with the view (the registry keeps what the binding shares).
 * @param host - the card's composer share.
 * @returns the model, absent until the first commit has opened it.
 */
function useComposerModel(host: ComposerHost): ComposerModel | undefined {
  const [model, setModel] = useState<ComposerModel>()
  useEffect(() => {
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
function useSnapshot(model: ComposerModel | undefined): Snapshot | undefined {
  const subscribe = useCallback((listener: () => void) => model?.subscribe(listener) ?? (() => {}), [model])
  const read = useCallback(() => model?.getSnapshot(), [model])
  return useSyncExternalStore(subscribe, read)
}

function CardComposer({ host, bar }: { readonly host: ComposerHost; readonly bar: ComposerBarViewProps }): ReactNode {
  const t = useWords()
  const model = useComposerModel(host)
  const snapshot = useSnapshot(model)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const card = bar.cardRef.current
    if (!card) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width)
    })
    observer.observe(card)
    return () => { observer.disconnect() }
  }, [bar.cardRef])
  const layout = composerLayout(width, snapshot?.chosen ?? null)
  const hint = snapshot?.hint
  const placeholder = hint && !bar.locked ? t(hint.placeholder) : bar.draft.placeholderText
  return (
    <div
      className={[V1_TOKENS_CLASS, css.composer].join(' ')}
      data-oa-composer=""
      data-oa-composer-instance={host.instance}
      data-oa-composer-ready={snapshot?.readiness}
      data-phase={snapshot?.phase}
    >
      {bar.notice?.level === 'info' && <div role="status">{bar.notice.text}</div>}
      {bar.toast && <div role="alert" onClick={bar.dismissToast}>{bar.toast.text}</div>}
      <div className={css.tray}>
        {snapshot?.phase === 'draft' && model && <LocationStrip model={model} host={host} location={snapshot.location} workspace={bar.workspace} />}
        <div ref={bar.cardRef} className={css.surface} tabIndex={-1} data-composer-card=""
          data-typing-elsewhere={bar.typingElsewhere ? '' : undefined}
          onClick={bar.workspaceTrigger ? bar.onRequestWorkspace : undefined} onMouseDown={bar.onCardMouseDown}>
          {bar.sessionId !== undefined && <div className={css.overlay} data-composer-overlay="">
            {bar.renderChild('conversation.input.overlay', {})}
          </div>}
          {bar.accessory}
          {bar.renderChild('conversation.input.attachments', bar.attachments)}
          <DraftEditor {...bar.draft} classNames={css} placeholderText={placeholder} />
          <Tools bar={bar} layout={layout} model={model} snapshot={snapshot} />
        </div>
      </div>
      <div className={css.below}>
        {snapshot && snapshot.phase !== 'draft' && <FixedPlace location={snapshot.location} />}
        {hint && <span className={css.hint}>{hint.parts.map(part => formatHint(part.key, t(part.action))).join(' · ')}</span>}
      </div>
      {bar.variant === 'composer' && bar.hasInput && bar.sessionId !== undefined && <div className={css.stats} data-composer-dock="">
        {bar.renderChild('conversation.composer.dock', {})}
      </div>}
      {model && snapshot && <QuickStarts snapshot={snapshot} model={model} />}
    </div>
  )
}


function formatHint(key: Hint['parts'][number]['key'], text: string) {
  if (!key) return text
  const symbol = key.key === 'Enter' ? '↩' : 'Esc'
  return (key.ctrl ? '⌃' : '') + (key.shift ? '⇧' : '') + symbol + ' ' + text
}
