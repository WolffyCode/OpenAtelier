import { HarnessError } from '@deepseek-ai/dsh-error'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { conversationPhase, type ConversationViewsProps, type WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ComposerRegistry } from '@openatelier/chat-composer-model'
import { ErrorBoundary } from '@openatelier/ui-brand/client'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type { ChatContentInfo, WorkspaceSwitch } from '@openatelier/component-chat/client/service'
import { referencedSessionId } from './session-reference.ts'
import { toDshSessionTarget, toOaSessionId } from '../session-ids.ts'
import { ForgeLinks } from './composer/ForgeLinks.tsx'
import { ComposerLanguage, type ComposerWords } from './composer/locales.ts'
import { ComposerHostContext, type ComposerHost } from './composer/host.ts'
import { Composition } from './composition.ts'
import { DirectoryChange, type DirectoryLock } from './directory-change.ts'
import { OA_EMBEDDED_DIRECTORY_BUSY, OA_EMBEDDED_UNSUPPORTED_TARGET } from './error-codes.ts'
import css from './Body.module.css'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    oaCanvasContent: unknown
  }
}

/** Current conversation, the Session it shows and its Workspace switch callback. */
export interface EmbeddedPanel {
  info: ChatContentInfo
  binding: SessionBinding
  select: WorkspaceSelectedHandler
  directoryGiven: ComposerHost['directoryGiven']
  directoryRegistered: ComposerHost['directoryRegistered']
}

/** What the panel's registration hands it: the plugin's composer models. */
export interface EmbeddedPanelInjected {
  forge: ComposerHost['forge']
  openReference: (info: ChatContentInfo, ref: string) => void
  translate: React.ContextType<typeof ComposerLanguage>
  home?: string | undefined
  composers: ComposerRegistry
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Session-scoped host of the embedded conversation. One renderer receives the active target and Workspace picker. */
    'oa.chat.embedded.panel': { kind: 'single'; scope: 'session'; owner: EmbeddedPanel }
  }
}

/**
 * Says in its own card that a conversation could not be drawn. Every card draws through the same registrations, and what
 * throws in one of those has it retired: the conversations of all the cards go.
 * @param props - the conversation shown, of which another one is tried anew, the words, and what is drawn.
 * @returns the conversation, or the failure with a way to open it again.
 */
function ConversationBoundary({ shown, t, children }: { shown: unknown; t: ComposerWords; children: ReactNode }) {
  const fallback = useCallback((again: () => void) => <div className={css.failed} role="alert">
    <p className={css.failedTitle}>{t('conversationFailed')}</p>
    <p>{t('conversationFailedHint')}</p>
    <Button variant="outline" size="sm" onClick={again}>{t('reopenConversation')}</Button>
  </div>, [t])
  return <ErrorBoundary place="A conversation" revision={shown} fallback={fallback}>{children}</ErrorBoundary>
}

function ChatView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

type PanelProps = PropsRuntime<'oa.chat.embedded.panel'> & PropsRenderFactories & EmbeddedPanelInjected

export function ConversationPanel(props: PanelProps) {
  return <ConversationBoundary shown={props.sessionId} t={props.translate}><Panel {...props} /></ConversationBoundary>
}

function Panel(props: PanelProps) {
  const {
    sessionId, useSession, useConversation, useSessions, renderFactorySlot, info, binding, select, directoryGiven, directoryRegistered,
    composers,
  } = props
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const blank = conversationPhase(session, conversation) === 'blank'
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const listedBlank = useSessions(state => state.byId[sessionId]?.blank)
  const hero = blank && (session.openState === 'open' || listedBlank === true)
  const settling = blank && session.openState === 'loading' && !hero
  const phase = hero ? 'hero' : 'active'
  const { id, visible, viewed } = info.component
  // Around the whole content, so the composer view DSH renders deep inside its slots finds this card.
  const composerHost = useMemo<ComposerHost>(() => ({
    openReference: (ref) => { props.openReference(info, ref) },
    composers, forge: props.forge, binding, instance: id, renderFactorySlot, home: props.home, directoryGiven, directoryRegistered,
  }), [composers, binding, id, renderFactorySlot, props.home, directoryGiven, directoryRegistered, props.openReference, props.forge, info])
  return (
    <ComposerLanguage.Provider value={props.translate}>
      <ComposerHostContext.Provider value={composerHost}>
        <ForgeLinks key={sessionId} useInput={props.useInput} sessionId={sessionId} cwd={cwd} forge={props.forge} />
        {renderFactorySlot('conversation.content', {
          variant: 'embedded', composerOwnsWorkspace: true, phase: settling ? 'settling' : phase, hero, onWorkspaceSelected: select,
          surface: { instance: id, onScreen: visible, viewed },
        }, { slots: { views: ChatView } })}
      </ComposerHostContext.Provider>
    </ComposerLanguage.Provider>
  )
}

export class EmbeddedSessions {
  constructor(private readonly ctx: Context) {}

  /** Resolve the canonical mention against the current catalog, even when a conversation has since been renamed. */
  openReference(info: ChatContentInfo, ref: string): void {
    const id = referencedSessionId(ref)
    if (!id) return
    const match = this.ctx.sessions.list.getSnapshot().byId[id]
    if (!match) return
    const session = toOaSessionId(match.id)
    const parent = match.origin === 'subagent' && match.parentId ? toOaSessionId(match.parentId) : undefined
    void this.ctx.canvas.open({
      scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session, ...(parent ? { parent } : {}) } },
    }, { from: info.component.id, userInitiated: true, inNewCard: true })
  }

  acquire(info: ChatContentInfo): SessionReference {
    const { target } = info
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (target.type !== 'session') throw new HarnessError('Expected a Session target', OA_EMBEDDED_UNSUPPORTED_TARGET)
    return this.ctx.sessions.retain(toDshSessionTarget(target, this.ctx.sessions), {
      source: 'oaCanvasContent', facets: { conversation: true },
    })
  }

  /** Give a tab's blank conversation another workspace until the signal aborts or the tab closes. */
  async switchWorkspace({ info, signal, ...request }: Omit<WorkspaceSwitch, 'info'> & { readonly info: ChatContentInfo }): Promise<void> {
    await this.ctx.chatComponent.switchWorkspace({ info, signal: AbortSignal.any([signal, info.component.signal]), ...request })
  }

  /**
   * Give the keyboard to one card's composer of the Session: a Session open in several cards has one per card, named
   * by the tab's component id (its surface instance).
   */
  focus(reference: SessionReference, instance: string): void {
    this.ctx.conversation.input.for(reference.binding.ctx).focus(instance)
  }

  tell(reference: SessionReference, text: string): void {
    this.ctx.conversation.input.for(reference.binding.ctx).notify('error', text, 'seen')
  }
}

/** Whether the keyboard is in this card's message input, and not in another box of the card or anywhere else. */
function isTypingIn(body: HTMLElement | null): boolean {
  const input = document.activeElement?.closest('[data-composer-input]') ?? null
  return input !== null && body?.contains(input) === true
}

interface Mount {
  reference: SessionReference
  select: WorkspaceSelectedHandler
  directoryGiven: ComposerHost['directoryGiven']
  directoryRegistered: ComposerHost['directoryRegistered']
}

interface EmbeddedProps {
  acquire: (info: ChatContentInfo) => SessionReference
  switchWorkspace: EmbeddedSessions['switchWorkspace']
  focus: (reference: SessionReference, instance: string) => void
  /** Says above the composer what went wrong. */
  tell: (reference: SessionReference, text: string) => void
  directoryLock: DirectoryLock
  carrySettings: WorkspaceSwitch['carrySettings']
  translate: ComposerWords
}

type BodyProps = PropsRuntime<'oa.chat.content'> & PropsRenderSlots<'oa.chat.embedded.panel'> & EmbeddedProps

export function EmbeddedBody(props: BodyProps) {
  const info = props.useChatContentInfo()
  return <ConversationBoundary shown={info.target.session} t={props.translate}><Body {...props} info={info} /></ConversationBoundary>
}

function Body(props: BodyProps & { info: ChatContentInfo }) {
  const { info, SessionProvider, renderSlot, acquire, switchWorkspace, focus, tell, directoryLock, carrySettings } = props
  const [mount, setMount] = useState<Mount>()
  const [failure, setFailure] = useState<string>()
  const body = useRef<HTMLDivElement>(null)
  const [composition] = useState(() => new Composition())
  const [change] = useState(() => new DirectoryChange(directoryLock))
  // Before the effect that lets the Session go: a draft waiting for a word to end moves while its Session is still held.
  useLayoutEffect(() => () => { composition.end() }, [composition])
  // In the commit that mounts the body, not after it: React draws the conversation before the browser takes the next
  // key, so a tab moved to another card has its input in the same task its old card went away in.
  useLayoutEffect(() => {
    const reference = acquire(info)
    const { sessionId } = reference.binding
    // DSH draws every Session anew, so the input being typed in leaves the page with the Session shown before, and the
    // keyboard with it. It is still here now; the new input takes the keyboard in the same task.
    if (isTypingIn(body.current)) focus(reference, info.component.id)
    setMount({
      reference,
      directoryGiven: async (registered) => {
        try {
          await change.register(sessionId, registered)
        } catch (error) {
          // Not begun, as a setting or message is under way: the pick that follows begins the change, or says so.
          if (error instanceof HarnessError && error.code === OA_EMBEDDED_DIRECTORY_BUSY) return true
          tell(reference, error instanceof Error ? error.message : String(error))
          return false
        }
        return true
      },
      directoryRegistered: (pick) => { change.handOver(pick) },
      select: async (workspace, moveDraft) => {
        try {
          await change.run(sessionId, signal => switchWorkspace({
            info, workspace, signal, carrySettings, moveDraft, readyToMove: () => composition.ended(signal),
          }))
        } catch (error) {
          tell(reference, error instanceof Error ? error.message : String(error))
          throw error
        }
      },
    })
    return () => {
      // Let go only after this commit: a tab moved to another card (its card merged, the tab dragged out) unmounts its
      // body here and mounts one in the new card in the same commit. Releasing at once dropped the last reference, so
      // DSH tore the session down and opened it again, and for that time no input took a key (owner 2026-12-17: a
      // merge loses no key). Held across the commit, the new body gets the live session with the same draft editor.
      queueMicrotask(() => { reference.release() })
    }
  }, [acquire, switchWorkspace, focus, tell, composition, change, carrySettings, info.target, info.component.signal])

  // The keyboard request is answered in the commit that mounts the body, not once the session reports ready: that
  // waits on the Host even for a session already open, and a key typed meanwhile found no input. The input takes the
  // keyboard as soon as its editor is on the page (DraftEditorRuntime.focus waits for its root).
  useLayoutEffect(() => {
    if (!mount) return
    const { focusRequest, signal } = info.component
    let live = true
    const receive = () => {
      if (!live || signal.aborted) return
      const { seq, taken } = focusRequest.getSnapshot()
      if (seq <= taken) return
      focus(mount.reference, info.component.id)
      info.focus.focusTaken(seq)
    }
    const stop = focusRequest.subscribe(receive)
    receive()
    mount.reference.ready.catch((error: unknown) => {
      if (live && !signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    })
    return () => {
      live = false
      stop()
    }
  }, [mount, info, focus])

  return <div
    ref={body}
    className={css.root}
    onCompositionStart={() => { composition.start() }}
    onCompositionEnd={() => { composition.end() }}
  >
    {failure && <div role="alert">{failure}</div>}
    {mount && <SessionProvider session={mount.reference}>
      {renderSlot('oa.chat.embedded.panel', {
        info, binding: mount.reference.binding, select: mount.select, directoryGiven: mount.directoryGiven,
        directoryRegistered: mount.directoryRegistered,
      })}
    </SessionProvider>}
  </div>
}
