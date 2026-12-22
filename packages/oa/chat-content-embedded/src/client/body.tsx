import { HarnessError } from '@deepseek-ai/dsh-error'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { conversationPhase, type ConversationViewsProps, type WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ComposerRegistry } from '@openatelier/chat-composer-model'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type { ChatContentInfo, WorkspaceSwitch } from '@openatelier/component-chat/client/service'
import { referencedSessionId } from './session-reference.ts'
import { toDshSessionTarget, toOaSessionId } from '../session-ids.ts'
import { ComposerLanguage } from './composer/locales.ts'
import { ComposerHostContext, type ComposerHost } from './composer/host.ts'
import type { CarriedSettings } from './carried-settings.ts'
import { Composition } from './composition.ts'
import { DirectoryChange, type DraftPlaces } from './directory-change.ts'
import { OA_EMBEDDED_UNSUPPORTED_TARGET } from './error-codes.ts'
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
}

/** What the panel's registration hands it: the plugin's composer models. */
export interface EmbeddedPanelInjected {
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

function ChatView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

export function ConversationPanel(props: PropsRuntime<'oa.chat.embedded.panel'> & PropsRenderFactories & EmbeddedPanelInjected) {
  const { sessionId, useSession, useConversation, useSessions, renderFactorySlot, info, binding, select, directoryGiven, composers } = props
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const blank = conversationPhase(session, conversation) === 'blank'
  const listedBlank = useSessions(state => state.byId[sessionId]?.blank)
  const hero = blank && (session.openState === 'open' || listedBlank === true)
  const settling = blank && session.openState === 'loading' && !hero
  const phase = hero ? 'hero' : 'active'
  const { id, visible, viewed } = info.component
  // Around the whole content, so the composer view DSH renders deep inside its slots finds this card.
  const composerHost = useMemo<ComposerHost>(() => ({
    openReference: (ref) => { props.openReference(info, ref) },
    composers, binding, instance: id, renderFactorySlot, home: props.home, directoryGiven,
  }), [composers, binding, id, renderFactorySlot, props.home, directoryGiven, props.openReference, info])
  return (
    <ComposerLanguage.Provider value={props.translate}>
      <ComposerHostContext.Provider value={composerHost}>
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

  picker(info: ChatContentInfo): (
    workspace: WorkspaceSwitch['workspace'], handover: Pick<WorkspaceSwitch, 'carrySettings' | 'moveDraft'>,
  ) => Promise<void> {
    let latest: AbortController | undefined
    return async (workspace, handover) => {
      latest?.abort()
      latest = new AbortController()
      const signal = AbortSignal.any([latest.signal, info.component.signal])
      await this.ctx.chatComponent.switchWorkspace({ info, workspace, signal, ...handover })
    }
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

  /** The conversations as a tab changing its directory needs them. */
  readonly places: DraftPlaces = {
    inputOf: (session) => {
      const binding = this.ctx.sessions.binding(session)
      return binding === undefined ? undefined : this.ctx.conversation.input.for(binding.ctx)
    },
    filesReady: async (session) => {
      const binding = this.ctx.sessions.binding(session)
      return binding !== undefined && this.ctx.conversation.draftFilesReady(binding)
    },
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
}

interface EmbeddedProps {
  acquire: (info: ChatContentInfo) => SessionReference
  picker: EmbeddedSessions['picker']
  focus: (reference: SessionReference, instance: string) => void
  /** Says above the composer what went wrong. */
  tell: (reference: SessionReference, text: string) => void
  places: DraftPlaces
  /** @returns the settings of one change of directory. */
  carriedSettings: () => CarriedSettings
}

export function EmbeddedBody(props: PropsRuntime<'oa.chat.content'> & PropsRenderSlots<'oa.chat.embedded.panel'> & EmbeddedProps) {
  const { useChatContentInfo, SessionProvider, renderSlot, acquire, picker, focus, tell, places, carriedSettings } = props
  const info = useChatContentInfo()
  const [mount, setMount] = useState<Mount>()
  const [failure, setFailure] = useState<string>()
  const body = useRef<HTMLDivElement>(null)
  const [composition] = useState(() => new Composition())
  const [change] = useState(() => new DirectoryChange(places))
  // Before the effect that lets the Session go: a draft waiting for a word to end moves while its Session is still held.
  useLayoutEffect(() => () => { composition.end() }, [composition])
  // In the commit that mounts the body, not after it: React draws the conversation before the browser takes the next
  // key, so a tab moved to another card has its input in the same task its old card went away in.
  useLayoutEffect(() => {
    const reference = acquire(info)
    const select = picker(info)
    // DSH draws every Session anew, so the input being typed in leaves the page with the Session shown before, and the
    // keyboard with it. It is still here now; the new input takes the keyboard in the same task.
    if (isTypingIn(body.current)) focus(reference, info.component.id)
    setMount({
      reference,
      // Making the project moves nothing yet; the pick that follows does, and begins before this is through.
      directoryGiven: (registered) => { void change.run(reference.binding.sessionId, () => registered) },
      select: async (workspace, moveDraft) => {
        try {
          const settings = carriedSettings()
          await change.run(reference.binding.sessionId, move => select(workspace, {
            carrySettings: (to, from) => settings.carry(to, from),
            moveDraft: async (to, from = reference.binding.sessionId) => {
              // Half a word goes with neither input: the draft, and the tab after it, wait until it is spelled.
              await composition.ended(places.inputOf(from)?.state)
              const problem = await settings.catchUp(to, from)
              move(to, () => { moveDraft(to, from) }, problem === undefined)
              if (problem !== undefined) places.inputOf(to)?.notify('error', problem, 'seen')
            },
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
  }, [acquire, picker, focus, tell, composition, change, places, carriedSettings, info.target, info.component.signal])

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
      {renderSlot('oa.chat.embedded.panel', { info, binding: mount.reference.binding, select: mount.select, directoryGiven: mount.directoryGiven })}
    </SessionProvider>}
  </div>
}
