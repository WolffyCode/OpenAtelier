/** Route sidebar navigation to the canvas window that received it. */
import type { AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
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
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentType, ComponentId } from '@openatelier/canvas/client/contract'
import { sceneOfAddress } from '@openatelier/component-chat/client/link-scenes'
import type {} from '@openatelier/component-chat/client/service'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import { SignInAction, type SignInInjected } from './sign-in.tsx'
import { CHAT_KIND, CHAT_SCENES } from '@openatelier/component-chat/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'

const PLAN = 'openatelier.plan'
const planState = z.strictObject({ address: z.string().regex(/^dsh-resource:\/\/plan(?:-review)?\/[^/?#]+\/[^?#]+$/u) })

const TASK = 'openatelier.scheduled-task'
const TASK_ADDRESS = 'dsh-resource://schedule/'
const taskState = z.strictObject({ address: z.string().regex(/^dsh-resource:\/\/schedule\/[^/?#]+$/u) })

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [PLAN]: z.infer<typeof planState>
    [TASK]: z.infer<typeof taskState>
  }
}

interface PlanInjected {
  readonly hooks: { readonly planReviews: AgentSessionsService['planReviews'] }
}

type PlanTabProps = PropsRuntime<'canvas.component.body'> & PropsRenderFactories & InjectFace<PlanInjected> & PropsLocale<'oaOpenBridge'>

// The tab keeps only the address. Its text is the waiting request's own, so it is there again after the canvas was
// switched or the window reloaded, and gone once the request was answered.
function PlanTab({ useComponentInfo, usePlanReviews, renderFactorySlot, t }: PlanTabProps) {
  const { address } = useComponentInfo<typeof PLAN>().component.state
  const review = usePlanReviews(reviews => reviews.get(address))
  return renderFactorySlot('plan.preview', { address, review, gone: t('planHandled') })
}

type TaskTabProps = PropsRuntime<'canvas.component.body'> & PropsRenderFactories

// DSH's own detail of the task, which goes with the task: deleting it there closes the tab.
function TaskTab({ useComponentInfo, renderFactorySlot }: TaskTabProps) {
  const { component, actions } = useComponentInfo<typeof TASK>()
  const onDeleted = () => { void actions.close() }
  const id = brandString<ScheduleId>(decodeURIComponent(component.state.address.slice(TASK_ADDRESS.length)))
  return renderFactorySlot('schedule.task', { id, onDeleted })
}

const locale = 'oaOpenBridge'
const zh = {
  signIn: '去登录',
  plan: '计划', task: '定时任务', terminal: '在终端里打开', again: '再跑一次', notYet: '这类内容这一版还不能在画布上看',
  planHandled: '这份计划已经处理过', againSeveralLines: '多行命令填不进终端', againHidden: '有看不见的字符',
}
const en = {
  signIn: 'Sign in',
  plan: 'Plan', task: 'Scheduled task', terminal: 'Open in terminal', again: 'Run again', notYet: 'This version cannot display this content on the canvas yet.',
  planHandled: 'This plan has already been handled', againSeveralLines: 'Several lines', againHidden: 'Invisible characters',
} satisfies typeof zh
const ja = {
  signIn: 'ログインする',
  plan: '計画', task: 'スケジュールタスク', terminal: 'ターミナルで開く', again: '再実行', notYet: 'この種類の内容は、このバージョンではまだキャンバスに表示できません。',
  planHandled: 'この計画は処理済みです', againSeveralLines: '複数行のコマンド', againHidden: '見えない文字を含む',
} satisfies typeof zh
const es = {
  signIn: 'Iniciar sesión',
  plan: 'Plan', task: 'Tarea programada', terminal: 'Abrir en terminal', again: 'Volver a ejecutar', notYet: 'Esta versión aún no puede mostrar este contenido en el lienzo.',
  planHandled: 'Este plan ya se ha gestionado', againSeveralLines: 'Varias líneas', againHidden: 'Caracteres invisibles',
} satisfies typeof zh
const fr = {
  signIn: 'Se connecter',
  plan: 'Plan', task: 'Tâche planifiée', terminal: 'Ouvrir dans le terminal', again: 'Relancer', notYet: 'Cette version ne peut pas encore afficher ce contenu sur le canevas.',
  planHandled: 'Ce plan a déjà été traité', againSeveralLines: 'Plusieurs lignes', againHidden: 'Caractères invisibles',
} satisfies typeof zh
const de = {
  signIn: 'Anmelden',
  plan: 'Plan', task: 'Geplante Aufgabe', terminal: 'Im Terminal öffnen', again: 'Erneut ausführen', notYet: 'Diese Version kann diesen Inhalt noch nicht auf der Leinwand anzeigen.',
  planHandled: 'Dieser Plan wurde bereits bearbeitet', againSeveralLines: 'Mehrere Zeilen', againHidden: 'Unsichtbare Zeichen',
} satisfies typeof zh
const ru = {
  signIn: 'Войти',
  plan: 'План', task: 'Запланированная задача', terminal: 'Открыть в терминале', again: 'Повторить', notYet: 'Эта версия пока не может показать такое содержимое на холсте.',
  planHandled: 'Этот план уже обработан', againSeveralLines: 'Несколько строк', againHidden: 'Невидимые символы',
} satisfies typeof zh
const pt = {
  signIn: 'Iniciar sessão',
  plan: 'Plano', task: 'Tarefa agendada', terminal: 'Abrir no terminal', again: 'Executar novamente', notYet: 'Esta versão ainda não pode mostrar este conteúdo na tela.',
  planHandled: 'Este plano já foi tratado', againSeveralLines: 'Várias linhas', againHidden: 'Caracteres invisíveis',
} satisfies typeof zh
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

/** The plugins whose content the two kinds here are: a plan is a file, a scheduled task belongs to conversations. */
const FILE_PLUGIN = '@openatelier/component-editor'
const CHAT_PLUGIN = '@openatelier/component-chat'

/** Browser services the plugin uses. */
export const inject = ['remote', 'remote.workspaceFiles', 'agentSessions', 'sidebarRight', 'canvas', 'contextMenus', 'locale']

/**
 * Capture the source before showing feedback. A destination address can refer to an entirely different Session.
 * @param ctx - Window services for navigation, canvas state and localized notifications.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(locale, { zh, en, ja, es, fr, de, ru, pt }), 'open bridge: messages')
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() }, 'open bridge: target lookup')
  const t = ctx.locale.bind(locale)
  ctx.inject(['slots'], (scope) => {
    const type: CanvasComponentType<typeof PLAN> = {
      kind: PLAN, implementation: '@openatelier/dsh-open-bridge#plan', label: () => t('plan'),
      plugin: FILE_PLUGIN, defaultSize: { w: 560, h: 480 }, host: 'client', multiple: true, inGrid: false,
      state: planState, identity: state => state.address,
      accepts: { [CHAT_SCENES.document]: target => planState.safeParse(target).data },
    }
    scope.effect(() => scope.canvas.registerType(type), 'open bridge: plans')
    scope.effect(() => scope.slots.inject('canvas.component.body', () => scope.slots.register({
      name: 'canvas.component.body', key: type.implementation, locale,
      inject: (): PlanInjected => ({ hooks: { planReviews: scope.agentSessions.planReviews } }),
    }, PlanTab)), 'open bridge: plan document')
    const task: CanvasComponentType<typeof TASK> = {
      kind: TASK, implementation: '@openatelier/dsh-open-bridge#task', label: () => t('task'),
      plugin: CHAT_PLUGIN, glyph: 'general/history', defaultSize: { w: 560, h: 520 }, host: 'client', multiple: true, inGrid: false,
      state: taskState, identity: state => state.address,
      accepts: { [CHAT_SCENES.document]: target => taskState.safeParse(target).data },
    }
    scope.effect(() => scope.canvas.registerType(task), 'open bridge: scheduled tasks')
    scope.effect(() => scope.slots.inject('canvas.component.body', () => scope.slots.register({
      name: 'canvas.component.body', key: task.implementation,
    }, TaskTab)), 'open bridge: scheduled task detail')
  })
  ctx.inject(['terminal'], (scope) => {
    scope.effect(() => scope.contextMenus.register({
      id: 'openatelier.command', target: 'shell-command', order: 10,
      resolve({ sessionId, cwd, command: recorded }) {
        const from = originComponent(scope, sessionId)
        if (from === undefined || !isAbsoluteWorkspacePath(cwd)) return []
        const run = async (prefill?: string): Promise<void> => {
          const options = prefill === undefined ? { from, cwd } : { from, cwd, prefill }
          const result = await scope.terminal.open(options)
          if (result.status === 'rejected') scope.contextMenus.notify(result.message, false)
        }
        const command = recorded.replace(/[\r\n]+$/u, '')
        let refusal: string | undefined
        if (!scope.terminal.canPrefill(command)) refusal = t(/[\r\n]/u.test(command) ? 'againSeveralLines' : 'againHidden')
        return [
          { id: 'open', label: t('terminal'), run: () => run() },
          { id: 'again', label: t('again'), run: () => run(command), ...refusal === undefined ? {} : { disabled: true, disabledReason: refusal } },
        ]
      },
    }), 'open bridge: terminal actions')
  })
  ctx.inject(['slots', 'terminal', 'conversation'], (scope) => {
    const offer = async (session: SessionId, prefill: string): Promise<void> => {
      const from = originComponent(scope, session)
      const result = await scope.terminal.open({ ...from === undefined ? {} : { from }, prefill })
      if (result.status === 'rejected') scope.contextMenus.notify(result.message, false)
    }
    scope.effect(() => scope.slots.inject('conversation.chat.turn-error.actions', () => scope.slots.register({
      name: 'conversation.chat.turn-error.actions', id: 'agent-sign-in', order: -1, locale,
      inject: (sessionId: SessionId): SignInInjected => ({
        hooks: {
          entries: scope.agentSessions.sessions, agents: scope.agentSessions.agents, block: scope.conversation.blocks.storeFor(sessionId),
        },
        canOffer: line => scope.terminal.canPrefill(line),
        offer: (session, line) => { void offer(session, line) },
      }),
    }, SignInAction)), 'open bridge: sign in')
  })
  ctx.effect(() => ctx.sidebarRight.registerOpenHandler({
    canOpen: kind => kind === 'browser'
      ? ctx.canvas.canOpen({ scene: CHAT_SCENES.web, target: { address: 'https://example.invalid/' } })
      : unavailable,
    open(request) {
      const canvasId = ctx.canvas.currentCanvas.getSnapshot()
      const componentId = originComponent(ctx, request.origin)
      console.debug('Canvas open', { canvasId, componentId, entry: request.entry, trigger: request.trigger })
      const failed = () => {
        if (!closing.signal.aborted) ctx.contextMenus.notify(t('notYet'), false)
      }
      const asked = request.entry === 'tab' ? request.options.params : undefined
      if (request.entry === 'tab' && request.kind === 'scheduleTask' && asked !== undefined && 'sessionId' in asked) {
        // The task goes beside the conversation its card stands in, which the opener names only here.
        const from = originComponent(ctx, request.origin ?? asked.sessionId)
        const target = { address: TASK_ADDRESS + encodeURIComponent(asked.id) }
        const options = { ...from === undefined ? {} : { from }, userInitiated: request.trigger === 'user' }
        void ctx.canvas.open({ scene: CHAT_SCENES.document, target }, options).catch(failed)
        return
      }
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
        const result = await ctx.canvas.open(target, {
          ...componentId === undefined ? {} : { from: componentId },
          userInitiated: request.trigger === 'user',
          ...isAlwaysNew ? { alwaysNew: true } : {},
        })
        if (line === undefined) return
        // With the file in several cards the user is asked which one, and the line is gone to in the one picked.
        const shown = result.status === 'choosing' ? await result.picked : result
        if (shown !== undefined && 'componentId' in shown) ctx.get('editor')?.goTo(shown.componentId, line)
      }
      void open().catch(failed)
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
