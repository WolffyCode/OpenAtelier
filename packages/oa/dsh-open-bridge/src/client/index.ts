/** Route sidebar navigation to the canvas window that received it. */
import type {} from '@openatelier/component-editor/client/contract'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { sceneOfAddress } from '@openatelier/component-chat/client/link-scenes'
import type {} from '@openatelier/component-chat/client/service'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import { CHAT_KIND, CHAT_SCENES } from '@openatelier/component-chat/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

const locale = 'oaOpenBridge'
const zh = { notYet: '这类内容这一版还不能在画布上看' }
const en = { notYet: 'This version cannot display this content on the canvas yet.' } satisfies typeof zh
const ja = { notYet: 'この種類の内容は、このバージョンではまだキャンバスに表示できません。' } satisfies typeof zh
const es = { notYet: 'Esta versión aún no puede mostrar este contenido en el lienzo.' } satisfies typeof zh
const fr = { notYet: 'Cette version ne peut pas encore afficher ce contenu sur le canevas.' } satisfies typeof zh
const de = { notYet: 'Diese Version kann diesen Inhalt noch nicht auf der Leinwand anzeigen.' } satisfies typeof zh
const ru = { notYet: 'Эта версия пока не может показать такое содержимое на холсте.' } satisfies typeof zh
const pt = { notYet: 'Esta versão ainda não pode mostrar este conteúdo na tela.' } satisfies typeof zh
const unavailable = { getSnapshot: () => false, subscribe: () => () => {} }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Feedback for a sidebar destination the canvas cannot display. */
    oaOpenBridge: keyof typeof zh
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
  ctx.effect(() => ctx.locale.register(locale, { zh, en, ja, es, fr, de, ru, pt }), 'open bridge: messages')
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.sidebarRight.registerOpenHandler({
    canOpen: kind => kind === 'browser'
      ? ctx.canvas.canOpen({ scene: CHAT_SCENES.web, target: { address: 'https://example.invalid/' } })
      : unavailable,
    open(request) {
      const canvasId = ctx.canvas.currentCanvas.getSnapshot()
      const componentId = originComponent(ctx, request.origin)
      console.debug('Canvas open', { canvasId, componentId, entry: request.entry, trigger: request.trigger })
      let address: string | undefined
      if (request.entry === 'resource') address = request.address
      if (request.entry === 'tab' && request.kind === 'browser') {
        const params = request.options.params
        if (params && 'url' in params && typeof params.url === 'string' && sceneOfAddress(params.url) === CHAT_SCENES.web) address = params.url
      }
      const scene = address === undefined ? undefined : sceneOfAddress(address)
      if (address === undefined || scene === undefined) {
        ctx.contextMenus.notify(t('notYet'), false)
        return
      }
      // An address goes through the canvas, which routes it by the source tab's link rule for its scene and says
      // itself when no component shows it yet. Asked for beside (⇧-click, middle click), it takes a new card whatever
      // the rule (S9 K10).
      const isAlwaysNew = request.options.preferNewPane === true
      const line = request.entry === 'resource' ? request.options.params?.line : undefined
      ctx.canvas.open(
        { scene, target: { address } },
        {
          ...componentId === undefined ? {} : { from: componentId },
          userInitiated: request.trigger === 'user',
          ...isAlwaysNew ? { alwaysNew: true } : {},
        },
      ).then((result) => {
        if (line !== undefined && (result.status === 'opened' || result.status === 'revealed')) {
          ctx.get('editor')?.goTo(result.componentId, line)
        }
      }).catch(() => { ctx.contextMenus.notify(t('notYet'), false) })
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
