/**
 * Minimal consumer kept for X4: the content provider, the `oa.chat.content` body and the Workspace switch, with
 * Session ids crossing through the single conversion point.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { ChatContentInfo, ChatContentProvider } from '@openatelier/component-chat/client/contract'
import { toDshSessionId, toOaSessionId } from '../session-ids.ts'

/** 1a: local `session` targets are this provider's. */
export function dshSessionProvider(local: HostId): ChatContentProvider {
  return {
    id: 'dsh-session',
    resolve: async (target, host) => target.type === 'session' && (host === undefined || host === local) ? 'mine' : 'not-mine',
  }
}

/** The DSH Session the body holds. */
export function dshSessionOf(info: ChatContentInfo): SessionId {
  if (info.target.type !== 'session') throw new Error('chat-content-embedded: not a session target')
  return toDshSessionId(info.target.session)
}

/** Step four of the first-screen Workspace switch. */
export function adoptWorkspaceSession(info: ChatContentInfo, created: SessionId): void {
  info.replaceTarget({ type: 'session', session: toOaSessionId(created) })
}

export function EmbeddedBody({ useChatContentInfo }: PropsRuntime<'oa.chat.content'>) {
  const info = useChatContentInfo()
  const request = info.component.focusRequest.getSnapshot()
  if (request.seq > request.taken) info.focus.focusTaken(request.seq)
  return <div data-session={dshSessionOf(info)} />
}

export function registerEmbedded(ctx: Context, local: HostId): void {
  ctx.effect(() => ctx.chatComponent.registerContentProvider(dshSessionProvider(local)))
}
