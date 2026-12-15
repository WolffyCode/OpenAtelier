/**
 * Minimal consumer kept for Y5: find the chat component that issued a right-sidebar open request by its source
 * Session; the DSH id crosses to an OA id through the single conversion point.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { CHAT_KIND } from '@openatelier/component-chat/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

function targetsSession(state: unknown, session: OaSessionId): boolean {
  if (typeof state !== 'object' || state === null || !('target' in state)) return false
  const target: unknown = state.target
  return typeof target === 'object' && target !== null && 'session' in target && target.session === session
}

/**
 * The chat component that issued this open, fixed when the request arrives.
 * @param ctx - the plugin Context with the canvas service.
 * @param origin - the request's source Session, if the caller had one.
 * @returns the component, or `undefined` when no chat component holds that Session.
 */
export function originComponent(ctx: Context, origin: SessionId | undefined): ComponentId | undefined {
  if (origin === undefined) return undefined
  const session = toOaSessionId(origin)
  return ctx.canvas.components.getSnapshot().find(entry => entry.kind === CHAT_KIND && targetsSession(entry.state, session))?.id
}

/** Browser services the plugin uses. */
export const inject = ['sidebarRight', 'canvas', 'contextMenus', 'locale']

/** Mount the browser half; it registers nothing yet. */
export function apply(): void {}
