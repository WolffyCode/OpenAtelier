import type { AgentPermissionRequest, TabRecord } from '@openatelier/contracts-backend'
import { methods } from '@openatelier/contracts-backend'
import type { PluginConnection } from '@openatelier/frontend-plugin-kernel'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { mountChatContent } from '../../src/client/views/index.ts'
import { agent, fixture, target } from '../model/fixtures.ts'

export type Scenario = 'tool' | 'command' | 'question' | 'questions' | 'short' | 'secret' | 'codex' | 'claude' | 'auto'

function request(kind: Scenario): AgentPermissionRequest {
  const id = 'request'
  if (kind === 'tool') return { id, kind: 'tool', name: 'Bash', provider: 'claude', input: { command: 'echo sample' } }
  if (kind === 'command') return { id, kind: 'tool', name: 'Bash', provider: 'claude',
    input: { command: 'pnpm install\n'.repeat(12), cwd: '/work/sample', description: '装依赖' } }
  if (kind === 'questions') {
    const color = { header: '颜色', question: '按钮用什么颜色？', isOther: true,
      options: [{ label: '蓝色', description: '跟现在的主按钮一样' }, { label: '绿色' }] }
    const secret = { header: '密钥', question: '填一下密钥', isSecret: true, options: [] }
    return { id, name: 'Ask', kind: 'question', provider: 'claude', input: { questions: [color, { ...color, header: '第二题' }, secret] } }
  }
  if (kind === 'question') return { id, name: 'Ask', kind: 'question', provider: 'claude',
    input: { questions: [{ header: '颜色', question: '选哪个？', options: [{ label: '蓝色' }] }] } }
  if (kind === 'short') return { id, name: 'Plan', kind: 'plan', provider: 'codex', input: { plan: '按计划完成。' },
    actions: [{ id: 'implement', label: 'Implement', behavior: 'allow', variant: 'primary' }] }
  if (kind === 'secret') return {
    id, name: 'Ask', kind: 'question', provider: 'codex',
    input: { questions: [{ header: '密钥', question: '请输入密钥', isSecret: true, options: [] }] },
  }
  const plan = '## 发布前检查\n\n' + Array.from({ length: 22 }, (_, i) => (i + 1) + '. 检查变更并记录结果。').join('\n') +
    '\n\n最后一步，确认所有检查完成。'
  const actions: NonNullable<AgentPermissionRequest['actions']> = [
    { id: 'reject', label: 'Reject', behavior: 'deny' },
    { id: 'implement', label: 'Implement', behavior: 'allow', variant: 'primary' },
  ]
  if (kind !== 'codex') actions.push({ id: 'implement_resume', behavior: 'allow',
    label: kind === 'auto' ? 'Implement with Auto mode' : 'Implement with Bypass' })
  return { id, name: 'Plan', kind: 'plan', provider: kind === 'codex' ? 'codex' : 'claude', input: { plan }, actions }
}

const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

export async function open(kind: Scenario, width: number, height: number, failed = false) {
  let gate: Promise<void> | undefined
  let refusal: Promise<void> | undefined
  let refuse: (() => void) | undefined
  let taken: (() => Promise<void>) | undefined
  const item = request(kind)
  let pendingPermissions: AgentPermissionRequest[] = []
  const f: ReturnType<typeof fixture> = fixture({
    [methods.get]: async () => ({ agent: { ...agent, pendingPermissions }, project: null }),
    async [methods.send](...args) {
      await gate
      f.sends.push(args)
      return { messageId: args[2]!.messageId, deliveryStatus: 'queued', guidance: 'wait' }
    },
    ...failed && { [methods.respond]: async () => {
      await refusal
      throw new Error('等待回执超时，请检查连接是否正常，确认请求没有送达后再试一次。')
    } },
  })
  const root = document.createElement('div')
  root.style.background = '#282c34'
  const resize = (w: number, h: number) => {
    root.style.width = w + 'px'
    root.style.height = h + 'px'
  }
  resize(width, height)
  document.body.append(root)
  let tab: TabRecord = { kind: 'oa:chat', id: 'one', target }
  const writes: string[] = []
  let connected!: Parameters<PluginConnection['subscribe']>[0]
  const sessions = new Sessions({
    api: f.api,
    connection: {
      online: true, reconnect() {},
      subscribe(listener) { connected = listener; void listener(true); return () => {} },
    },
    events: {
      close() {}, async saved() {}, status() {},
      patch(ids, fields) {
        if (!ids.has(tab.id)) throw new Error('Unexpected tab')
        tab = { ...tab, ...fields }
        writes.push(JSON.stringify(tab))
        sessions.reconcile([tab])
      },
    },
  })
  sessions.reconcile([tab])
  const model = sessions.model(tab)!
  await frame()
  let feed = f.feeds[0]!
  feed.snapshot(agent)
  const mount = () => mountChatContent(root, model, { onRead() {}, onReconnect() {} })
  let view = mount()
  await frame()
  return {
    async arrive() {
      pendingPermissions = [item]
      if (kind === 'short' || kind === 'codex') feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'first' })
      feed.event({ type: 'permission_requested', provider: item.provider, request: item })
      await frame()
    },
    /** Keep the send in flight until the request has arrived. */
    async sending() {
      const sent = Promise.withResolvers<void>()
      gate = sent.promise
      model.commands.composer.setText('另一句')
      const done = model.commands.composer.send()
      await frame()
      taken = async () => {
        sent.resolve()
        await done
        await frame()
      }
    },
    taken: () => taken?.(),
    /** The next answer waits for `refuse`. */
    holdAnswer() {
      const held = Promise.withResolvers<void>()
      refusal = held.promise
      refuse = held.resolve
    },
    async disconnect() {
      void connected(false, { name: 'Error', message: '连接断了' })
      await frame()
    },
    async reconnect() {
      await connected(true)
      feed = f.feeds.at(-1)!
      feed.snapshot({ ...agent, pendingPermissions })
      await frame()
    },
    async refuse() { refuse?.(); await frame() },
    /** The same kind again, right as this one is answered elsewhere. */
    async replace(as: Scenario = kind) {
      const next = { ...request(as), id: 'next' }
      feed.event({ type: 'permission_requested', provider: item.provider, request: next })
      feed.event({ type: 'permission_resolved', provider: item.provider, requestId: item.id, resolution: { behavior: 'deny' } })
      await frame()
    },
    /** The plugin is switched off and on. */
    async remount() {
      view.dispose()
      await frame()
      view = mount()
      await frame()
    },
    async leave() {
      root.remove()
      await frame()
    },
    async back() {
      document.body.append(root)
      view.onShow()
      view.focus()
      await frame()
    },
    async resize(w: number, h: number) { resize(w, h); await frame() },
    async enlarge() {
      resize(900, 700)
      view.focus()
      await frame()
    },
    async revisit() {
      root.hidden = true
      await frame()
      root.hidden = false
      view.onShow()
      view.focus()
      await frame()
    },
    async finish() {
      feed.event({ type: 'permission_resolved', provider: item.provider, requestId: item.id, resolution: { behavior: 'deny' } })
      await frame()
    },
    read() {
      const state = model.getSnapshot()
      return { writes, stopped: f.calls.filter(call => call.startsWith('cancel/')), sends: f.sends, decisions: f.decisions,
        draft: state.composer.text,
        errors: [state.composer.error, state.session.error, state.requests.failures] }
    },
  }
}
