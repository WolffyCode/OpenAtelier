/** Route sidebar navigation to the canvas window that received it. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { sceneOfAddress } from '@openatelier/canvas/client/link-classes'
import { CHAT_KIND } from '@openatelier/component-chat/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

const locale = 'oaOpenBridge'
const en = { notYet: 'This version cannot display this content on the canvas yet.' }
const zh = { notYet: '这类内容这一版还不能在画布上看' }
const unavailable = { getSnapshot: () => false, subscribe: () => () => {} }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Feedback for a sidebar destination the canvas cannot display. */
    oaOpenBridge: keyof typeof en
  }
}

function targetsSession(state: unknown, session: OaSessionId): boolean {
  if (typeof state !== 'object' || state === null || !('target' in state)) {
    return false
  }
  const target = state.target
  return typeof target === 'object' && target !== null && 'session' in target && target.session === session
}

function originComponent(ctx: Context, origin: SessionId | undefined): ComponentId | undefined {
  if (origin === undefined) {
    return undefined
  }
  const session = toOaSessionId(origin)
  return ctx.canvas.components.getSnapshot().find(entry => entry.kind === CHAT_KIND && targetsSession(entry.state, session))?.id
}

/** Browser services the plugin uses. */
export const inject = ['sidebarRight', 'canvas', 'contextMenus', 'locale']

/**
 * Capture the source before showing feedback. A destination address can refer to an entirely different Session.
 * @param ctx - Window services for navigation, canvas state and localized notifications.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'open bridge: messages')
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.sidebarRight.registerOpenHandler({
    canOpen: () => unavailable,
    open(request) {
      const canvasId = ctx.canvas.currentCanvas.getSnapshot()
      const componentId = originComponent(ctx, request.origin)
      console.debug('Canvas open', { canvasId, componentId, entry: request.entry, trigger: request.trigger })
      const scene = request.entry === 'resource' ? sceneOfAddress(request.address) : undefined
      if (request.entry !== 'resource' || scene === undefined) {
        ctx.contextMenus.notify(t('notYet'), false)
        return
      }
      // An address goes through the canvas, which routes it by the source tab's link rule for its scene and says
      // itself when no component shows it yet. Asked for beside (⇧-click, middle click), it takes a new card whatever
      // the rule (S9 K10).
      const isAlwaysNew = request.options.preferNewPane === true
      ctx.canvas.open(
        { scene, target: { address: request.address } },
        {
          ...componentId === undefined ? {} : { from: componentId },
          userInitiated: request.trigger === 'user',
          ...isAlwaysNew ? { alwaysNew: true } : {},
        },
      ).catch((error: unknown) => { console.error('Canvas open failed', error) })
    },
    // A link pointed at in a conversation draws the line to where its rule sends it (S9 三).
    point(request) {
      const componentId = originComponent(ctx, request.origin)
      const scene = request.address === undefined ? undefined : sceneOfAddress(request.address)
      const isPointingFromTab = componentId !== undefined && scene !== undefined
      ctx.canvas.pointLink(isPointingFromTab ? { from: componentId, scene } : undefined)
    },
  }), 'open bridge: sidebar navigation')
}
