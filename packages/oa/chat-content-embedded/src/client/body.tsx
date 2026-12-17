import { HarnessError } from '@deepseek-ai/dsh-error'
import { useLayoutEffect, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionReference, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import { conversationPhase, type ConversationViewsProps, type WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ChatContentInfo } from '@openatelier/component-chat/client/contract'
import { toDshSessionId, toDshSessionTarget, toOaSessionId } from '../session-ids.ts'
import { OA_EMBEDDED_UNSUPPORTED_TARGET } from './error-codes.ts'
import css from './Body.module.css'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    oaCanvasContent: unknown
  }
}

/** Current conversation and its Workspace switch callback. */
export interface EmbeddedPanel {
  info: ChatContentInfo
  select: WorkspaceSelectedHandler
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

export function ConversationPanel(props: PropsRuntime<'oa.chat.embedded.panel'> & PropsRenderFactories) {
  const { sessionId, useSession, useConversation, useSessions, renderFactorySlot, info, select } = props
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const blank = conversationPhase(session, conversation) === 'blank'
  const listedBlank = useSessions(state => state.byId[sessionId]?.blank)
  const hero = blank && (session.openState === 'open' || listedBlank === true)
  const settling = blank && session.openState === 'loading' && !hero
  const phase = hero ? 'hero' : 'active'
  const { id, visible, viewed } = info.component
  return renderFactorySlot('conversation.content', {
    variant: 'embedded', phase: settling ? 'settling' : phase, hero, onWorkspaceSelected: select,
    surface: { instance: id, onScreen: visible, viewed },
  }, { slots: { views: ChatView } })
}

/** The replacement reference outlives the old panel while the new target is being resolved. */
export class EmbeddedSessions {
  private readonly transfers = new Map<AbortSignal, SessionReference>()

  constructor(private readonly ctx: Context) {}

  private retain(target: SessionTarget) {
    return this.ctx.sessions.retain(target, { source: 'oaCanvasContent', facets: { conversation: true } })
  }

  acquire(info: ChatContentInfo): SessionReference {
    const { target, component } = info
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (target.type !== 'session') throw new HarnessError('Expected a Session target', OA_EMBEDDED_UNSUPPORTED_TARGET)
    const id = toDshSessionId(target.session)
    const pending = this.transfers.get(component.signal)
    if (pending) {
      this.transfers.delete(component.signal)
      if (pending.sessionId === id) return pending
      pending.release()
    }
    return this.retain(toDshSessionTarget(target, this.ctx.sessions))
  }

  picker(info: ChatContentInfo, lifetime: AbortSignal): WorkspaceSelectedHandler {
    let latest: AbortController | undefined
    return async (workspace, moveDraft) => {
      latest?.abort()
      latest = new AbortController()
      const signal = AbortSignal.any([latest.signal, lifetime, info.component.signal])
      if (signal.aborted) return
      const exclude = [...this.ctx.chatComponent.sessionsOnCanvas.getSnapshot()].map(toDshSessionId)
      let candidate: SessionReference | undefined
      try {
        const id = await this.ctx.uiWorkspace.connectWorkspace(workspace, { exclude })
        // eslint-disable-next-line typescript/no-unnecessary-condition -- Abort may occur during await.
        if (signal.aborted) return
        candidate = this.retain(id)
        moveDraft(id)
        const key = info.component.signal
        this.transfers.get(key)?.release()
        this.transfers.set(key, candidate)
        const held = candidate
        key.addEventListener('abort', () => {
          if (this.transfers.get(key) !== held) return
          this.transfers.delete(key)
          held.release()
        }, { once: true })
        info.replaceTarget({ type: 'session', session: toOaSessionId(id) })
      } catch (error) {
        if (candidate) {
          if (this.transfers.get(info.component.signal) === candidate) this.transfers.delete(info.component.signal)
          candidate.release()
        }
        // eslint-disable-next-line typescript/no-unnecessary-condition -- Abort may occur during await.
        if (!signal.aborted) throw error
      }
    }
  }

  /**
   * Give the keyboard to one card's composer of the Session: a Session open in several cards has one per card, named
   * by the tab's component id (its surface instance).
   */
  focus(reference: SessionReference, instance: string): void {
    this.ctx.conversation.input.for(reference.binding.ctx).focus(instance)
  }

  dispose(): void {
    for (const reference of this.transfers.values()) reference.release()
    this.transfers.clear()
  }
}

interface Mount {
  reference: SessionReference
  select: WorkspaceSelectedHandler
}

interface EmbeddedProps {
  acquire: (info: ChatContentInfo) => SessionReference
  picker: (info: ChatContentInfo, lifetime: AbortSignal) => WorkspaceSelectedHandler
  focus: (reference: SessionReference, instance: string) => void
}

export function EmbeddedBody(props: PropsRuntime<'oa.chat.content'> & PropsRenderSlots<'oa.chat.embedded.panel'> & EmbeddedProps) {
  const { useChatContentInfo, SessionProvider, renderSlot, acquire, picker, focus } = props
  const info = useChatContentInfo()
  const [mount, setMount] = useState<Mount>()
  const [failure, setFailure] = useState<string>()
  // In the commit that mounts the body, not after it: React draws the conversation before the browser takes the next
  // key, so a tab moved to another card has its input in the same task its old card went away in.
  useLayoutEffect(() => {
    const lifetime = new AbortController()
    const reference = acquire(info)
    const select = picker(info, lifetime.signal)
    setMount({
      reference,
      select: async (workspace, moveDraft) => {
        setFailure(undefined)
        try {
          await select(workspace, moveDraft)
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          throw error
        }
      },
    })
    return () => {
      lifetime.abort()
      // Let go only after this commit: a tab moved to another card (its card merged, the tab dragged out) unmounts its
      // body here and mounts one in the new card in the same commit. Releasing at once dropped the last reference, so
      // DSH tore the session down and opened it again, and for that time no input took a key (owner 2026-12-17: a
      // merge loses no key). Held across the commit, the new body gets the live session with the same draft editor.
      queueMicrotask(() => { reference.release() })
    }
  }, [acquire, picker, info.target, info.component.signal])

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

  return <div className={css.root}>
    {failure && <div role="alert">{failure}</div>}
    {mount && <SessionProvider session={mount.reference}>
      {renderSlot('oa.chat.embedded.panel', { info, select: mount.select })}
    </SessionProvider>}
  </div>
}
