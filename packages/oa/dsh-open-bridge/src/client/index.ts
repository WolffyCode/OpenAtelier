/** Route sidebar navigation to the canvas window that received it. */
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/component-editor/client/contract'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import { absoluteFileAddress, isAbsoluteWorkspacePath, parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type {} from '@openatelier/component-terminal/client/contract'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { directoryPlace } from '@deepseek-ai/dsh-session/directory-place'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-client-ui-plan/client'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentType, ComponentId } from '@openatelier/canvas/client/contract'
import { sceneOfAddress } from '@openatelier/component-chat/client/link-scenes'
import type {} from '@openatelier/component-chat/client/service'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import { CHAT_KIND, CHAT_SCENES } from '@openatelier/component-chat/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

const PLAN = 'openatelier.plan'
const planState = z.strictObject({ address: z.string().regex(/^dsh-resource:\/\/plan(?:-review)?\/[^/?#]+\/[^?#]+$/u) })
type Review = { readonly markdown: string; readonly title: string }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [PLAN]: z.infer<typeof planState>
  }
}

function PlanTab({ useComponentInfo, renderFactorySlot, read }: PropsRuntime<'canvas.component.body'> & PropsRenderFactories & {
  read: (address: string) => Review | undefined
}) {
  const { address } = useComponentInfo<typeof PLAN>().component.state
  return renderFactorySlot('plan.preview', { address, review: read(address) })
}

const locale = 'oaOpenBridge'
const zh = { plan: '计划', terminal: '在终端里打开', again: '再跑一次', notYet: '这类内容这一版还不能在画布上看' }
const en = { plan: 'Plan', terminal: 'Open in terminal', again: 'Run again', notYet: 'This version cannot display this content on the canvas yet.' } satisfies typeof zh
const ja = { plan: '計画', terminal: 'ターミナルで開く', again: '再実行', notYet: 'この種類の内容は、このバージョンではまだキャンバスに表示できません。' } satisfies typeof zh
const es = { plan: 'Plan', terminal: 'Abrir en terminal', again: 'Volver a ejecutar', notYet: 'Esta versión aún no puede mostrar este contenido en el lienzo.' } satisfies typeof zh
const fr = { plan: 'Plan', terminal: 'Ouvrir dans le terminal', again: 'Relancer', notYet: 'Cette version ne peut pas encore afficher ce contenu sur le canevas.' } satisfies typeof zh
const de = { plan: 'Plan', terminal: 'Im Terminal öffnen', again: 'Erneut ausführen', notYet: 'Diese Version kann diesen Inhalt noch nicht auf der Leinwand anzeigen.' } satisfies typeof zh
const ru = { plan: 'План', terminal: 'Открыть в терминале', again: 'Повторить', notYet: 'Эта версия пока не может показать такое содержимое на холсте.' } satisfies typeof zh
const pt = { plan: 'Plano', terminal: 'Abrir no terminal', again: 'Executar novamente', notYet: 'Esta versão ainda não pode mostrar este conteúdo na tela.' } satisfies typeof zh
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

// A file stat alone does not authorize listing a directory. Ask for the first page in the originating workspace.
async function destination(ctx: Context, address: string, origin: SessionId | undefined, signal: AbortSignal) {
  const scene = sceneOfAddress(address)
  if (scene === undefined) return undefined
  if (scene === CHAT_SCENES.web || scene === CHAT_SCENES.subagent || planState.safeParse({ address }).success) {
    return { scene, target: { address } } as const
  }
  const file = parseFileAddress(address)
  if (!file || origin === undefined || (file.scope === 'session' && file.sessionId !== origin)) return undefined
  const files = ctx.remote.workspaceFiles
  // Directory agents are not native Host sessions. Use the recorded workspace, never the clicked path, as their scope.
  const agent = ctx.agentSessions.sessions.getSnapshot().get(origin)
  const owner = agent === undefined ? origin : directoryPlace(agent.cwd)
  const status = await files.stat(owner, file.path, signal)
  if (status.ok) return { scene, target: { address: absoluteFileAddress(status.value.absolutePath) } } as const
  if (status.error.code !== 'workspace-file/not-regular-file' || status.error.details.kind !== 'directory') return undefined
  if (!isAbsoluteWorkspacePath(file.path)) return undefined
  const order = { by: 'name', isReversed: false, directoriesFirst: true, letterCase: 'mixed' } as const
  for await (const _page of files.list(owner, file.path, order, signal)) {
    return { scene: CHAT_SCENES.folder, target: { directory: file.path } } as const
  }
  return undefined
}

/** Browser services the plugin uses. */
export const inject = ['remote', 'remote.workspaceFiles', 'agentSessions', 'editor', 'sidebarRight', 'canvas', 'contextMenus', 'locale']

/**
 * Capture the source before showing feedback. A destination address can refer to an entirely different Session.
 * @param ctx - Window services for navigation, canvas state and localized notifications.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(locale, { zh, en, ja, es, fr, de, ru, pt }), 'open bridge: messages')
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() }, 'open bridge: target lookup')
  const t = ctx.locale.bind(locale)
  const reviews = new Map<string, Review>()
  ctx.inject(['slots'], (scope) => {
    const type: CanvasComponentType<typeof PLAN> = {
      kind: PLAN, implementation: '@openatelier/dsh-open-bridge#plan', label: () => t('plan'),
      glyph: 'g-code', color: 'paper', defaultSize: { w: 560, h: 480 }, host: 'client', multiple: true, inGrid: false,
      state: planState, identity: state => state.address,
      accepts: { [CHAT_SCENES.document]: target => planState.safeParse(target).data },
    }
    scope.effect(() => scope.canvas.registerType(type), 'open bridge: plans')
    scope.effect(() => scope.slots.inject('canvas.component.body', () => scope.slots.register({
      name: 'canvas.component.body', key: type.implementation, locale,
      inject: () => ({ read: (address: string) => reviews.get(address) }),
    }, PlanTab)), 'open bridge: plan document')
    scope.effect(() => scope.canvas.components.subscribe(() => {
      const active = new Set(scope.canvas.components.getSnapshot().flatMap((tab) => {
        const state = tab.kind === PLAN ? planState.safeParse(tab.state).data : undefined
        return state === undefined ? [] : [state.address]
      }))
      for (const key of reviews.keys()) if (!active.has(key)) reviews.delete(key)
    }), 'open bridge: temporary reviews')
  })
  ctx.inject(['terminal'], (scope) => {
    scope.effect(() => scope.contextMenus.register({
      id: 'openatelier.command', target: 'shell-command', order: 10,
      resolve({ sessionId, cwd, command }) {
        const from = originComponent(scope, sessionId)
        if (from === undefined || !isAbsoluteWorkspacePath(cwd)) return []
        const run = async (prefill?: string): Promise<void> => {
          const options = prefill === undefined ? { from, cwd } : { from, cwd, prefill }
          const result = await scope.terminal.open(options)
          if (result.status === 'rejected') scope.contextMenus.notify(t('notYet'), false)
        }
        return [
          { id: 'open', label: t('terminal'), run: () => run() },
          { id: 'again', label: t('again'), disabled: /\p{Cc}/u.test(command), run: () => run(command) },
        ]
      },
    }), 'open bridge: terminal actions')
  })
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
      if (address === undefined) {
        ctx.contextMenus.notify(t('notYet'), false)
        return
      }
      // An address goes through the canvas, which routes it by the source tab's link rule for its scene and says
      // itself when no component shows it yet. Asked for beside (⇧-click, middle click), it takes a new card whatever
      // the rule (S9 K10).
      const isAlwaysNew = request.entry === 'resource' && request.options.preferNewPane === true
      const params = request.entry === 'resource' ? request.options.params : undefined
      const line = params && 'line' in params ? params.line : undefined
      const open = async (): Promise<void> => {
        const target = await destination(ctx, address, request.origin, closing.signal)
        if (closing.signal.aborted || canvasId !== ctx.canvas.currentCanvas.getSnapshot()) return
        if (target === undefined) {
          ctx.contextMenus.notify(t('notYet'), false)
          return
        }
        if (params && 'planReview' in params) reviews.set(address, params.planReview)
        const result = await ctx.canvas.open(target, {
          ...componentId === undefined ? {} : { from: componentId },
          userInitiated: request.trigger === 'user',
          ...isAlwaysNew ? { alwaysNew: true } : {},
        })
        if (line !== undefined && (result.status === 'opened' || result.status === 'revealed')) {
          ctx.editor.goTo(result.componentId, line)
        }
      }
      void open().catch(() => {
        if (!closing.signal.aborted) ctx.contextMenus.notify(t('notYet'), false)
      })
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
