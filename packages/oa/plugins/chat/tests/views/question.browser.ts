/** Mount the real conversation view on a model driven by hand. */
import { createChatModel, type ChatState } from '../../src/client/model/index.ts'
import { mountChatContent } from '../../src/client/views/index.ts'
import { transcript } from '../../src/client/views/thread/transcript.ts'
import { styles } from '../../src/client/views/styles.ts'
import { methods } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
import { agent, answer, entry, fixture, page, prompt, target } from '../model/fixtures.ts'

const color = { header: '颜色', question: '按钮用什么颜色？', options: [{ label: '蓝色' }, { label: '绿色' }], isOther: true }
const secret = { header: '密钥', question: '填一下密钥', options: [], isSecret: true }
const ask = (questions: unknown[]): AgentPermissionRequest =>
  ({ id: 'ask', kind: 'question', name: 'Ask', provider: 'claude', input: { questions } })

/** Let what has arrived be handled. Not with a timer, because a test can stop those. */
const flush = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    resolve()
  }
  port2.postMessage(null)
})

function box(height: number, width = 440) {
  const container = document.createElement('div')
  container.style.cssText = 'width:' + width + 'px;height:' + height + 'px'
  document.body.append(container)
  return container
}

const samples = {
  question: ask([color]),
  secret: ask([secret]),
  read: { id: 'read', kind: 'tool', name: 'Read', title: '允许读取商品清单吗？', provider: 'claude',
    input: { 文件: '商品清单' } },
  write: { id: 'write', kind: 'tool', name: 'Write', title: '允许写入分类表吗？', provider: 'claude',
    input: { 文件: '分类表' } },
  raw: { ...ask([]), input: { 提问: '保留原价吗？' }, actions: [{ id: 'accept', label: '同意', behavior: 'allow' }] },
  tool: { id: 'ask', kind: 'tool', name: 'Bash', provider: 'claude', input: { command: 'echo sample' } },
  plan: { id: 'ask', kind: 'plan', name: 'ExitPlanMode', provider: 'claude', input: { plan: '步骤' } },
  // The most each kind has to fit: a long body, every button and every line of explanation.
  secrets: ask([color, color, { ...secret, question: '填一下 Linear 的密钥，只交给这个 MCP 服务器。' }]),
  resumable: {
    id: 'ask', kind: 'plan', name: 'ExitPlanMode', provider: 'claude', input: { plan: '一段一段的步骤\n\n'.repeat(12) }, actions: [
      { id: 'reject', label: 'Reject', behavior: 'deny' }, { id: 'implement', label: 'Implement', behavior: 'allow', variant: 'primary' },
      { id: 'implement_resume', label: 'Implement with Bypass', behavior: 'allow' },
    ],
  },
  command: { id: 'ask', kind: 'tool', name: 'Bash', provider: 'claude', input: { command: 'echo sample\n'.repeat(12), cwd: '/workspace' } },
} satisfies Record<string, AgentPermissionRequest>

/** Drive concurrent requests and release their receipts in any order. */
/** @param kinds - From the top. The newest request is there. */
export async function queue(...kinds: (keyof typeof samples)[]) {
  const f = fixture()
  const model = createChatModel({ target })
  const link = new AbortController()
  await model.connect(f.api, link.signal)
  const pendingPermissions = kinds.map((kind, index) => ({ ...samples[kind], id: String(index) })).reverse()
  f.feeds[0]!.snapshot({ ...agent, pendingPermissions })
  await flush()
  const held = new Map<string, PromiseWithResolvers<void>>()
  const respond = f.handlers[methods.respond]
  const delayed: typeof respond = async (...args) => {
    const result = await respond(...args)
    await held.get(args[1])?.promise
    return result
  }
  Object.assign(f.handlers, { [methods.respond]: delayed })
  const container = box(600)
  const view = mountChatContent(container, model, { onReconnect() {}, onRead() {} })
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  return {
    async size(width: number, height: number) {
      container.style.width = width + 'px'
      container.style.height = height + 'px'
      await frame()
    },
    async revisit() {
      container.remove()
      await frame()
      document.body.append(container)
      view.onShow()
      view.focus()
      await frame()
    },
    async remove(requestId: string) {
      f.feeds[0]!.event({ type: 'permission_resolved', provider: 'claude', requestId, resolution: { behavior: 'deny' } })
      await frame()
    },
    hold(id: string) { held.set(id, Promise.withResolvers()) },
    async finish(id: string, failure?: string) {
      if (failure) held.get(id)!.reject(new Error(failure))
      else held.get(id)!.resolve()
      held.delete(id)
      await flush()
    },
    answered: () => f.decisions.map(([, id]) => id),
    waiting: () => model.getSnapshot().requests.pending.map(request => request.id),
    disconnect() { link.abort(new Error('offline')) },
    async ask(kind: keyof typeof samples) {
      f.feeds[0]!.event({ type: 'permission_requested', provider: 'claude', request: { ...samples[kind], id: 'late' } })
      await flush()
    },
  }
}

/** Lay a request out beside a draft, then see what a pointer can reach. */
export async function layout(kind: keyof typeof samples, size: { width: number; height: number }, state: {
  draft?: string
  expanded?: boolean
  failed?: boolean
}) {
  const f = fixture(state.failed ? { [methods.respond]: async () => { throw new Error('refused by the provider, with a reason') } } : {})
  const model = createChatModel({ target })
  await model.connect(f.api)
  f.feeds[0]!.snapshot({ ...agent, pendingPermissions: [samples[kind]] })
  await flush()
  const container = box(size.height, size.width)
  mountChatContent(container, model, { onReconnect() {}, onRead() {} })
  const shadow = container.firstElementChild!.shadowRoot!
  if (state.draft) model.commands.composer.setText(state.draft)
  if (state.expanded) shadow.querySelector<HTMLElement>('[aria-label=展开输入框]')!.click()
  if (state.failed) await model.commands.requests.respond('ask', { behavior: 'deny' })
  if (kind === 'secrets') model.commands.requests.editQuestion('ask', { type: 'page', page: 2 })
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const card = shadow.querySelector<HTMLElement>('.approval')!
  const frame = container.getBoundingClientRect()
  const reach = (node: Element) => {
    const { left, top, width, height, bottom } = node.getBoundingClientRect()
    return bottom <= frame.bottom && shadow.elementFromPoint(left + width / 2, top + height / 2)?.closest(node.tagName) === node
  }
  const controls = [...card.querySelectorAll('.answers button,.question-foot .allow,.question-count,.question-missing,.question-kept')]
  const body = card.querySelector<HTMLElement>('.request-body')!
  const foot = card.querySelector('.answers,.question-foot')!.getBoundingClientRect()
  const warning = [...card.querySelectorAll('.plan-brief,.plan-detail')].filter(node => node.checkVisibility()).at(-1)
  const scroller = getComputedStyle(body).overflowY === 'visible' ? card : body
  const seen = scroller.getBoundingClientRect()
  const result = {
    covered: shadow.querySelector<HTMLElement>('.composer')!.inert,
    unreachable: controls.filter(node => !reach(node)).map(node => node.textContent),
    room: Math.round(Math.min(seen.bottom, foot.top) - seen.top),
    overflow: scroller.scrollHeight > scroller.clientHeight, scrolls: getComputedStyle(scroller).overflowY === 'auto',
    text: card.innerText, isWarned: !!warning && reach(warning) && warning.getBoundingClientRect().bottom <= foot.top,
  }
  container.remove()
  return result
}

export async function open(kind: 'color' | 'secret') {
  const questions = kind === 'color' ? [color, { ...color, header: '第二题' }] : [secret]
  const pendingPermissions = [ask(questions)]
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot({ ...agent, pendingPermissions })
  await flush()
  const container = box(322)
  const show = () => mountChatContent(container, model, { onReconnect() {}, onRead() {} })
  let view = show()
  return {
    form: () => model.getSnapshot().requests.forms.get('ask'),
    decisions: () => f.decisions.map(([, , response]) => response),
    async snapshot() {
      feed.snapshot({ ...agent, pendingPermissions: [ask(questions)] })
      await flush()
    },
    remount() {
      view.dispose()
      view = show()
    },
  }
}

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

/** Scroll until only the action row of one reply is left on screen, then finish and resume the turn. */
export async function scrolling() {
  const container = box(322)
  container.style.display = 'flex'
  const shadow = container.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  shadow.adoptedStyleSheets = [sheet]
  const thread = transcript({ onRead() {}, loadOlder() {}, context: { actions: undefined }, firstFailure: document.createElement('div') })
  shadow.append(thread.root)
  const replies = Array.from({ length: 30 }, (_, i) => ({ ...answer('段落' + i), messageId: 'part' + i }))
  const pages = [page([prompt('1'), ...replies].map((item, i) => entry(i + 1, item)))]
  const base = createChatModel().getSnapshot()
  const update = (running: boolean, waiting: boolean) => {
    const pending: ChatState['requests']['pending'] = waiting ? [ask([color])] : []
    thread.update({ ...base, session: { ...base.session, connection: 'oa:ready' },
      requests: { ...base.requests, pending }, timeline: { ...base.timeline, pages, running } })
  }
  const rows = () => [...thread.root.querySelectorAll('.assistant')]
  const shown = () => rows().filter(row => row.querySelector('.actions')!.checkVisibility({ visibilityProperty: true })).length
  update(false, false)
  // The end holds first.
  await new Promise(resolve => setTimeout(resolve, 150))
  const from = thread.root.getBoundingClientRect().top
  thread.root.scrollTop = rows()[10]!.querySelector('.actions')!.getBoundingClientRect().top - from - 4
  await frame()
  await frame()
  const measure = () => ({ shown: shown(), tops: rows().slice(9, 15).map(row => row.getBoundingClientRect().top) })
  const states = [measure()]
  for (const [running, waiting] of [[true, false], [false, true], [false, false]] as const) {
    update(running, waiting)
    await frame()
    states.push(measure())
  }
  return states
}

export async function approval(request: AgentPermissionRequest, width = 440, height = 322) {
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  f.feeds[0]!.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  const container = box(height, width)
  const view = mountChatContent(container, model, { onReconnect() {}, onRead() {} })
  return {
    decisions: () => f.decisions,
    async close() {
      view.dispose()
      container.remove()
      await model.dispose()
    },
  }
}
