import {
  PluginFeed, type AgentTimelineItem, type FetchAgentTimelinePayload as Page, type PreferencesFeed, type ReadingPosition,
} from '@openatelier/contracts-backend'
import { createChatModel, type ChatState } from '../../src/client/model/index.ts'
import type { LiveItem } from '../../src/client/model/types.ts'
import type { RowContext } from '../../src/client/views/thread/details/types.ts'
import { transcript } from '../../src/client/views/thread/transcript.ts'
import { mountChatContent } from '../../src/client/views/index.ts'
import { styles } from '../../src/client/views/styles.ts'
import { bootstrap, entry, fixture, id, page, target } from '../model/fixtures.ts'

type Entry = Page['entries'][number]
/** Long enough for a place to hold, and for the browser to say it stopped scrolling. */
const settled = () => new Promise<void>(resolve => setTimeout(resolve, 150))
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

export function talk(turns: number): AgentTimelineItem[] {
  return Array.from({ length: turns }, (_, n): AgentTimelineItem[] => [
    { type: 'user_message', text: '第 ' + n + ' 问' }, { type: 'reasoning', text: '想一想' },
    { type: 'tool_call', name: 'Bash', callId: 'c' + n, status: 'completed', error: null, detail: { type: 'shell', command: 'ls ' + n } },
    { type: 'assistant_message', messageId: 'm' + n, text: '第 ' + n + ' 答\n\n' + '一段正文。'.repeat(1 + n % 9) },
  ]).flat()
}
const entries = (items: AgentTimelineItem[]): Entry[] => items.map((item, i) => ({ ...entry(i + 1, item), turnId: 't' + Math.floor(i / 4) }))
const live = ({ item, turnId, seqStart }: Entry): LiveItem => ({ type: 'agent_stream', payload: {
  agentId: id, epoch: 'one', seq: seqStart, timestamp: '2026-01-01T00:00:00Z', event: { type: 'timeline', provider: 'codex', item, turnId },
} })

function view(parent: HTMLElement = document.body, reading?: ReadingPosition, loadOlder = () => {},
  context: RowContext = { actions: undefined }) {
  const host = document.createElement('div')
  host.style.cssText = 'display:flex;flex-direction:column;width:440px;height:400px'
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  shadow.adoptedStyleSheets = [sheet]
  const reads: (ReadingPosition | undefined)[] = []
  const thread = transcript({ reading, onRead: (position) => { reads.push(position) }, loadOlder, context, firstFailure: document.createElement('div') })
  shadow.append(thread.root)
  parent.append(host)
  const column = thread.root.querySelector<HTMLElement>('.column')!
  /** Rows as drawn, whichever parts they are in. */
  const rows = () => [...column.querySelectorAll('.part > :not(.activity)')]
  return { ...thread, column, reads, rows }
}
const base = createChatModel({ target }).getSnapshot()
const state = (timeline: Partial<ChatState['timeline']>): ChatState => ({ ...base,
  session: { ...base.session, connection: 'oa:ready' }, timeline: { ...base.timeline, ...timeline } })

/** Deliver one conversation in random pieces, out of order, and compare every step with a view that starts from there. */
export function random(rounds: number) {
  let seed = 11
  const choose = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  const source = entries(talk(6)).flatMap((row): Entry[] => {
    if (row.item.type !== 'assistant_message') return [row]
    const { text } = row.item
    const cut = 1 + choose(text.length - 1)
    return [text.slice(0, cut), text.slice(cut)].map(text => ({ ...row, item: { ...row.item, text } as AgentTimelineItem }))
  }).map((row, i) => ({ ...row, seqStart: i + 1, seqEnd: i + 1, sourceSeqRanges: [{ startSeq: i + 1, endSeq: i + 1 }] }))
  const wrong: string[] = []
  for (let round = 0; round < rounds; round++) {
    document.body.replaceChildren()
    const held = view()
    let start = choose(source.length)
    let end = start + choose(source.length - start)
    let pages = [page(source.slice(start, end))]
    let arrived: LiveItem[] = []
    let ends: ChatState['timeline']['ended'] = {}
    while (start > 0 || end < source.length) {
      if (start > 0 && (end === source.length || choose(3) === 0)) {
        const before = choose(start)
        pages = [page(source.slice(before, start)), ...pages]
        start = before
      } else if (choose(6) === 0) {
        arrived = []
        pages = [page(source.slice(start, end))]
      } else {
        const next = Math.min(source.length, end + 1 + choose(3))
        arrived = [...arrived, ...source.slice(end, next).map(live)]
        end = next
      }
      const running = choose(2) === 0
      if (choose(3) === 0) ends = { ...ends, ['t' + choose(6)]: ended((['completed', 'canceled', 'failed'] as const)[choose(3)]!, 't') }
      const current = state({ pages, live: arrived, running, ended: ends, ...(running && { turnId: 't' + choose(7) }) })
      held.update(current)
      const host = document.body.appendChild(document.createElement('div'))
      const fresh = view(host)
      fresh.update(current)
      const drawn = (thread: typeof held) => thread.rows().map(row => row.outerHTML).join('\n')
      if (drawn(held) !== drawn(fresh)) wrong.push(round + ': ' + start + '-' + end)
      fresh.dispose()
      host.remove()
    }
  }
  return wrong
}

/** Read in the middle or at the end of a conversation while a reply arrives below, or older messages above. */
export async function arrive(turns: number, where: 'top' | 'middle' | 'end', what: 'reply' | 'older') {
  document.body.replaceChildren()
  const all = entries(talk(turns))
  const older = all.slice(0, 40)
  let pages = [page(all.slice(40))]
  let arrived: LiveItem[] = []
  const thread = view()
  thread.update(state({ pages, running: true }))
  while (thread.rows().length < all.length - 40) await frame()
  await settled()
  if (where === 'middle') thread.root.scrollTop = thread.root.scrollHeight / 2
  if (where === 'top') thread.root.scrollTop = 0
  await settled()
  const top = thread.root.getBoundingClientRect().top
  const isSeen = (node: Element) => node.getBoundingClientRect().bottom > top
  const seen = thread.rows().find(isSeen)!
  const place = seen.getBoundingClientRect().top
  const before = thread.rows()

  let measured = new Set<Element>()
  const measure = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (thread.column.contains(this)) measured.add(this)
    return measure.call(this)
  }
  const touched = new Set<Node>()
  const observer = new MutationObserver(records => note(records))
  const note = (records: MutationRecord[]) => {
    for (const { target, addedNodes, removedNodes } of records) {
      for (const node of (target as Element).matches?.('.column, .part') ? [...addedNodes, ...removedNodes] : [target]) touched.add(node)
    }
  }
  observer.observe(thread.column, { childList: true, subtree: true, attributes: true, characterData: true })
  let most = 0
  try {
    for (let i = 0; i < 10; i++) {
      measured = new Set()
      if (what === 'older') pages = [page(older.splice(-4)), ...pages]
      else arrived = [...arrived, live({ ...entry(all.length + 1 + i,
        { type: 'assistant_message', messageId: 'new', text: '又一段。\n\n' }), turnId: 'new' })]
      thread.update(state({ pages, live: arrived, running: true }))
      most = Math.max(most, measured.size)
    }
  } finally { Element.prototype.getBoundingClientRect = measure }
  await settled()
  note(observer.takeRecords())
  observer.disconnect()
  return {
    most, moved: seen.getBoundingClientRect().top - place, disturbed: before.filter(node => touched.has(node)).length,
    toEnd: thread.root.scrollHeight - thread.root.clientHeight - thread.root.scrollTop,
  }
}

/** A tool that is first reported as something unknown, opened by the user, then goes on as the command it is. */
export function turning() {
  document.body.replaceChildren()
  const thread = view()
  const tool = { type: 'tool_call', name: 'Bash', callId: 'c', status: 'running', error: null } as const
  const show = (items: AgentTimelineItem[]) => thread.update(state({ pages: [page(entries(items))], running: true }))
  const command = (output: string): AgentTimelineItem => ({ ...tool, detail: { type: 'shell', command: 'ls', output } })
  show([{ ...tool, detail: { type: 'unknown', input: {}, output: null } }])
  show([command('甲')])
  const node = thread.rows()[0]!
  node.querySelector('button')!.click()
  show([command('甲\n乙')])
  return { count: thread.rows().length, isKept: thread.rows()[0] === node, text: node.textContent!.includes('乙') }
}

/** A message on its way, through its arrival in the conversation, whichever the model clears first. */
export async function sending() {
  document.body.replaceChildren()
  const thread = view()
  const outgoing = [{ messageId: 'm1', text: '在路上' }, { messageId: 'm2', text: '' }].map((message, i) => ({ ...message,
    attachments: i ? [{ type: 'uploaded_file' as const, id: 'f', fileName: '图.png', mimeType: 'image/png', size: 1, path: '/f' }] : [] }))
  const all = entries(talk(30))
  let arrived: LiveItem[] = []
  const show = (messages: typeof outgoing) => {
    const current = state({ pages: [page(all)], live: arrived, running: true })
    thread.update({ ...current, composer: { ...current.composer, outgoing: messages } })
    return [...thread.column.querySelectorAll('.userRow')].slice(-2).map(row => row.textContent)
  }
  const place = () => {
    const [row] = [...thread.column.querySelectorAll('.userRow')].slice(-2)
    const { top, height } = row!.getBoundingClientRect()
    return [Math.round(top), Math.round(height)]
  }
  const before = show([])
  await settled()
  const sent = show(outgoing)
  const order = thread.column.querySelector('.outgoing')!.nextElementSibling!.className
  await settled()
  const waiting = place()
  arrived = [live({ ...entry(all.length + 1, { type: 'user_message', text: '在路上', clientMessageId: 'm1' }), turnId: 'new' })]
  const both = show(outgoing)
  await settled()
  return { before, sent, order, both, waiting, real: place(), after: show([]).at(-1), left: thread.column.querySelectorAll('.outgoing').length }
}

type Turn = { items: AgentTimelineItem[]; seconds?: number; metrics?: Entry['turnMetrics']; isUntagged?: boolean }
/** Turns `t0`, `t1` and so on, each beginning with a question and taking so many seconds. */
function turnsOf(turns: Turn[]) {
  let seq = 0
  let clock = Date.parse('2026-01-01T00:00:00Z')
  return turns.flatMap(({ items, seconds = 0, metrics, isUntagged }, n) => {
    const all: AgentTimelineItem[] = [{ type: 'user_message', text: '第 ' + n + ' 问' }, ...items]
    return all.map((item, i): Entry => {
      const isLast = i === all.length - 1
      if (isLast) clock += seconds * 1000
      return { ...entry(++seq, item), timestamp: new Date(clock).toISOString(), turnId: isUntagged && isLast ? undefined : 't' + n,
        ...(isLast && metrics && { turnMetrics: metrics }) }
    })
  })
}
const say = (text: string): AgentTimelineItem => ({ type: 'assistant_message', messageId: text, text })
const run = (status: 'completed' | 'canceled'): AgentTimelineItem =>
  ({ type: 'tool_call', name: 'Bash', callId: status, status, error: null, detail: { type: 'shell', command: 'ls' } })
const ended = (type: 'completed' | 'canceled' | 'failed', turnId: string) =>
  ({ type: 'turn_' + type, provider: 'codex', turnId, reason: 'stop', error: '坏了' }) as ChatState['timeline']['ended'][string]
const summaries = (thread: ReturnType<typeof view>) => thread.rows().flatMap((row, index) => {
  const line = row.querySelector('.summary')
  return line ? [index + (row.firstElementChild === line ? ' 上 ' : ' 下 ') + line.textContent] : []
})

/** Turns as they are read from history, where only some kinds of end leave a trace. */
export function reopened() {
  document.body.replaceChildren()
  const thread = view()
  thread.update(state({ pages: [page(turnsOf([
    { items: [run('completed'), say('答完了')], seconds: 75, metrics: [{ label: 'Tokens', value: '1' }] },
    { items: [say('快答')], seconds: 9, metrics: [{ label: 'Elapsed', value: '2.5s' }] },
    { items: [{ type: 'assistant_message', text: '[System Error] 没额度了' }], seconds: 3, isUntagged: true },
    { items: [say('先看看'), run('canceled')], seconds: 4 },
    { items: [say('说到一半')], seconds: 5 },
    { items: [run('canceled')], seconds: 6 },
    { items: [run('completed')] },
    { items: [say('[System Error] 是日志里的一行')], seconds: 7, metrics: [{ label: 'Tokens', value: '1' }] },
    { items: [say('[System Error] 也是引用')], seconds: 8 },
    { items: [say('一闪')], seconds: 0.02 },
    { items: [say('差一点一分钟')], seconds: 59.96 },
  ]))] }))
  return summaries(thread)
}

/** One conversation while its turns end, late and out of order. */
export function ending() {
  document.body.replaceChildren()
  const pages = [page(turnsOf([{ items: [say('一')], seconds: 3 }, { items: [say('二')], seconds: 4 }]))]
  const thread = view()
  const steps: Partial<ChatState['timeline']>[] = [
    { running: true, turnId: 't1' },
    { running: false, ended: { t1: ended('completed', 't1') } },
    { running: true, turnId: 't2', ended: { t1: ended('completed', 't1') } },
    { running: true, turnId: 't2', ended: { t1: ended('completed', 't1'), t0: ended('canceled', 't0') } },
    { running: false, ended: { t0: ended('failed', 't0') } },
  ]
  return steps.map((timeline) => {
    thread.update(state({ pages, ...timeline }))
    return summaries(thread)
  })
}

/** The question of the next turn arrives while all that is known is that something runs. */
export function following() {
  document.body.replaceChildren()
  const all = turnsOf([{ items: [say('一')], seconds: 3 }, { items: [] }])
  const thread = view()
  return [all.slice(0, 2), all].map((shown) => {
    thread.update(state({ pages: [page(all.slice(0, 2))], live: shown.slice(2).map(live), running: true }))
    return summaries(thread)
  })
}

/** How often one more piece of text looks at the tools before it, in a turn that has very many. */
export async function longTurn(tools: number) {
  document.body.replaceChildren()
  let looks = 0
  const items = Array.from({ length: tools }, (_, i): AgentTimelineItem => {
    const tool = { type: 'tool_call' as const, name: 'Bash', callId: 'c' + i, status: 'completed' as const, error: null,
      detail: { type: 'shell' as const, command: 'ls' } }
    return Object.defineProperty(tool, 'name', { get() { looks++; return 'Bash' }, enumerable: true })
  })
  const all = entries([{ type: 'user_message', text: '问' }, ...items, say('答')]).map(row => ({ ...row, turnId: 't0' }))
  const pages = [page(all)]
  let arrived: LiveItem[] = []
  const thread = view()
  const show = (timeline = {}) => { thread.update(state({ pages, live: arrived, running: true, turnId: 't0', ...timeline })) }
  show()
  while (thread.rows().length < all.length) await frame()
  const counts = Array.from({ length: 4 }, (_, i) => {
    looks = 0
    arrived = [...arrived, live({ ...entry(all.length + 1 + i, say('答')), turnId: 't0' })]
    show()
    return looks
  })
  show({ running: false, turnId: undefined, ended: { t0: ended('completed', 't0') } })
  return { counts, lines: summaries(thread).map(line => line.replace(/^\d+ /, '')) }
}

/** A reply that came without its text, after everything has ended. */
export function wordless() {
  document.body.replaceChildren()
  const thread = view()
  const bare = { ...entry(2, { type: 'assistant_message' } as AgentTimelineItem), turnId: undefined }
  thread.update(state({ pages: [page([entry(1, { type: 'user_message', text: '前面' }), bare, { ...entry(3, { type: 'user_message', text: '后面' }), turnId: 'next' }])] }))
  return thread.rows().map(row => row.querySelector('.bubble, .detail-toggle')?.textContent)
}

/** One record that cannot be drawn between others, a message after it, and at last a report of it that can. */
export function unreadable() {
  const broken = [{ type: 'read' }, { type: 'shell' }, { type: 'search' }, undefined]
  return broken.map((detail) => {
    document.body.replaceChildren()
    const thread = view()
    const tool = { type: 'tool_call', name: 'Tool', callId: 'c', status: 'running', error: null } as const
    const record = { ...tool, detail } as unknown as AgentTimelineItem
    const before: AgentTimelineItem = { type: 'user_message', text: '前面' }
    const after: AgentTimelineItem = { type: 'assistant_message', messageId: 'm', text: '后面' }
    const pages = [page(entries([before, record, after]))]
    const show = (live: LiveItem[]) => {
      thread.update(state({ pages, live, running: true }))
      return thread.rows().map(row => (row.querySelector('.bubble, .markdown, .detail-toggle')!).textContent)
    }
    const opening = show([])
    thread.rows()[1]!.querySelector('button')!.click()
    const raw = thread.rows()[1]!.querySelector('.code-lines')!.textContent
    const more = [live({ ...entry(4, record), turnId: 't0' }), live({ ...entry(5, { type: 'user_message', text: '新来的' }), turnId: 't1' })]
    const arrived = show(more)
    const isOpen = !!thread.rows()[1]!.querySelector('.code-lines')
    const repaired = show([...more, live({ ...entry(6, { ...tool, detail: { type: 'read', filePath: 'a.ts' } }), turnId: 't0' })])
    return { opening, isWhole: raw!.includes('"callId": "c"'), arrived, isOpen, repaired }
  })
}

export async function senderLinks() {
  const f = fixture()
  const hostId = 'page-host'
  const model = createChatModel({ target, hostId })
  const opened: string[] = []
  const unexpected = async () => { throw new Error('Unexpected tab command') }
  const box = document.body.appendChild(document.createElement('div'))
  box.style.cssText = 'width:440px;height:400px'
  // The view mounts before the connection reveals the server's instance ID.
  mountChatContent(box, model, {
    onRead() {}, onReconnect() {},
    chat: {
      readPreferences: () => new PluginFeed<PreferencesFeed>(() => {}),
      editPreferences: unexpected, suggestDirectories: unexpected, uploadFile: unexpected, readImage: unexpected,
      async openAgent(agentId) { opened.push(agentId) },
    },
  })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  const send = (seq: number, id: string, title: string, serverId: string) => feed.live(seq, {
    type: 'tool_call', name: 'agent_message', callId: id, status: 'completed', error: null,
    detail: { type: 'plain_text', text: '', icon: 'bot' },
    agentMessage: { event: 'message', sender: { id, title, serverId }, text: '核对完了' },
  })
  send(1, 'local-sender', '查配置', bootstrap.instanceId)
  send(2, 'remote-sender', '查目录', hostId)
  return opened
}

/** Pieces of a reply that arrive within one frame, over a selection in its first paragraph. */
export async function burst() {
  document.body.replaceChildren()
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  const box = document.createElement('div')
  box.style.cssText = 'width:440px;height:400px'
  document.body.append(box)
  mountChatContent(box, model, { onRead() {}, onReconnect() {} })
  const say = (seq: number, text: string) => feed.live(seq, { type: 'assistant_message', messageId: 'a', text })
  say(1, '选中这几个字\n\n```ts\nconst a = 1\n```\n\n后面')
  await new Promise(resolve => setTimeout(resolve, 60))
  const column = box.querySelector('.oa-chat')!.shadowRoot!.querySelector('.column')!
  const paragraph = column.querySelector('.markdown p')!
  const selection = getSelection()!
  selection.setBaseAndExtent(paragraph.firstChild!, 2, paragraph.firstChild!, 4)
  column.querySelector<HTMLButtonElement>('.block .copy')!.click()
  await new Promise(resolve => setTimeout(resolve, 60))
  const block = column.querySelector('.block')!
  const done = block.innerHTML
  let draws = 0
  const observer = new MutationObserver(() => { draws++ })
  observer.observe(column.querySelector('.markdown')!, { childList: true, subtree: true, characterData: true })
  await frame()
  for (let i = 0; i < 12; i++) {
    say(2 + i, '一片')
    await Promise.resolve()
  }
  await new Promise(resolve => setTimeout(resolve, 0))
  await frame()
  await frame()
  return {
    draws, text: column.querySelector('.markdown')!.lastElementChild!.textContent,
    kept: column.querySelector('.markdown p') === paragraph && selection.toString(),
    copied: column.querySelector('.block') === block && block.innerHTML === done,
  }
}

/** The tab is left while a long reply is still being written, and comes back after some hundred characters more. */
export async function leftWhileWriting(where: 'middle' | 'end') {
  document.body.replaceChildren()
  const all = entries(talk(20))
  const arrived: LiveItem[] = []
  const thread = view()
  const { root } = thread
  const { host } = root.getRootNode() as ShadowRoot
  function write(paragraph: number) {
    const text = '第 ' + paragraph + ' 段，' + '一段正文。'.repeat(12) + '\n\n'
    arrived.push(live({ ...entry(all.length + 1 + arrived.length, { type: 'assistant_message', messageId: 'long', text }), turnId: 'long' }))
    thread.update(state({ pages: [page(all)], live: [...arrived], running: true }))
  }
  for (let i = 0; i < 40; i++) write(i)
  await settled()
  if (where === 'middle') root.scrollTop -= 900
  await settled()
  const paragraphs = () => [...thread.column.querySelectorAll('.markdown p')].filter(node => node.textContent!.endsWith('一段正文。') && node.textContent!.includes('段，'))
  const top = (node: Element) => node.getBoundingClientRect().top - root.getBoundingClientRect().top
  const index = paragraphs().findIndex(node => top(node) >= 0)
  const before = top(paragraphs()[index]!)

  host.remove()
  for (let i = 40; i < 50; i++) {
    write(i)
    await frame()
  }
  document.body.append(host)
  thread.restore()
  await settled()
  const moved = where === 'middle' ? top(paragraphs()[index]!) - before : 0
  write(50)
  await settled()
  return { moved, toEnd: root.scrollHeight - root.clientHeight - root.scrollTop }
}

/** The user scrolls up in the last reply of a conversation at rest, and then another message arrives. */
export async function readWhileIdle(questions: number) {
  document.body.replaceChildren()
  const items: AgentTimelineItem[] = Array.from({ length: questions }, (_, n) => ({ type: 'user_message', text: '第 ' + n + ' 问' }))
  const all = entries([...items, { type: 'assistant_message', messageId: 'long', text: '一段正文。\n\n'.repeat(60) }])
  const thread = view()
  const { root } = thread
  const pages = [page(all)]
  thread.update(state({ pages }))
  while (thread.rows().length < all.length) await frame()
  await settled()
  root.scrollTop -= 700
  await settled()
  const before = root.scrollTop
  const isNoted = !root.querySelector<HTMLElement>('.to-end')!.hidden
  thread.update(state({ pages, live: [live(entry(all.length + 1, { type: 'user_message', text: '接着问' }))] }))
  await settled()
  return { isNoted, moved: root.scrollTop - before }
}

const kinds = {
  paragraphs: (n: number) => '第 ' + n + ' 段。' + Array.from({ length: 12 }, (_, i) => n + '-' + i + ' 句话说得不长也不短，').join('') + '\n\n',
  list: (n: number) => Array.from({ length: 3 }, (_, i) => '- ' + n + '-' + i + ' 条，' + '列表里的话也会折成好几行，'.repeat(6)).join('\n') + '\n\n段落 ' + n + '\n\n',
  table: (n: number) => '| 名称 | 说明 |\n|---|---|\n' + ('| 甲 ' + n + ' | ' + '表格里的字也会折行，'.repeat(8) + ' |\n').repeat(3) + '\n段落 ' + n + '\n\n',
  code: (n: number) => '```ts\n' + Array.from({ length: 12 }, (_, i) => 'const value' + n + '_' + i + ' = ' + i).join('\n') + '\n```\n\n' + '代码后面的话，'.repeat(20) + '\n\n',
}

/** Each character of the text in view, by looking at all of them, and the height at which its line begins. */
function firstCharacter(root: HTMLElement) {
  const { top } = root.getBoundingClientRect()
  const walker = document.createTreeWalker(root.querySelector('.column')!, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (text.parentElement!.closest('button, .actions, .code-head, .banner')) continue
    range.selectNodeContents(text)
    if (range.getBoundingClientRect().bottom <= top) continue
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i)
      range.setEnd(text, i + 1)
      const line = range.getClientRects()[0]
      if (line && line.bottom > top) return { text, i }
    }
  }
  throw new Error('No text in view')
}

/**
 * The card becomes wider and narrower while a long message is read.
 *
 * @param isWriting Whether the reply goes on, and is drawn before the view hears of its new width.
 * @returns How far the line with the first character in view has moved after each change.
 */
export async function readWhileResized(kind: keyof typeof kinds | 'question', isWriting: boolean) {
  document.body.replaceChildren()
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  const box = document.createElement('div')
  const resize = (width: number) => { box.style.cssText = 'width:' + width + 'px;height:400px' }
  resize(440)
  document.body.append(box)
  mountChatContent(box, model, { onRead() {}, onReconnect() {} })
  let seq = 1
  const text = kind === 'question' ? kinds.paragraphs : kinds[kind]
  const long = Array.from({ length: 24 }, (_, n) => text(n)).join('')
  feed.live(seq, { type: 'user_message', text: kind === 'question' ? long : '问' })
  feed.live(++seq, { type: 'assistant_message', messageId: 'long', text: kind === 'question' ? kinds.paragraphs(0).repeat(8) : long })
  await settled()
  await settled()
  const root = box.querySelector('.oa-chat')!.shadowRoot!.querySelector<HTMLElement>('.transcript')!
  root.scrollTop = root.scrollHeight * (kind === 'question' ? 0.3 : 0.45)
  await settled()
  const { text: node, i } = firstCharacter(root)
  const range = document.createRange()
  const top = () => {
    range.setStart(node, i)
    range.setEnd(node, i + 1)
    return range.getClientRects()[0]!.top - root.getBoundingClientRect().top
  }
  const before = top()
  const moved: number[] = []
  // Maximized and restored, then dragged wider and narrower by its edge.
  for (const widths of [[1000], [440], [460, 500, 560, 640], [600, 520, 430, 340], [440]]) {
    for (const width of widths) {
      if (isWriting) feed.live(++seq, { type: 'assistant_message', messageId: 'long', text: '接着说，' })
      for (let n = 0; n < 20; n++) await Promise.resolve()
      resize(width)
      await frame()
    }
    await settled()
    moved.push(Math.round(top() - before))
  }
  return { moved, isRead: !root.querySelector<HTMLElement>('.to-end')!.hidden }
}

/**
 * The tab comes back in the frame that also draws what the reply went on with, and then the user scrolls as it goes on.
 *
 * @param how Whether the reply also went on while the tab was left, or did not. Or its card is out of view, where the
 * canvas puts it back without a word, whether or not it told that it hid the tab.
 */
export async function backWhileWriting(how: 'written' | 'quiet' | 'outOfView' | 'neverTold') {
  document.body.replaceChildren()
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  const box = document.createElement('div')
  box.style.cssText = 'width:440px;height:400px'
  document.body.append(box)
  const content = mountChatContent(box, model, { onRead() {}, onReconnect() {} })
  let seq = 1
  feed.live(seq, { type: 'user_message', text: '说长一点' })
  const write = () => feed.live(++seq, { type: 'assistant_message', messageId: 'long', text: '第 ' + seq + ' 段，' + '一段正文。'.repeat(12) + '\n\n' })
  while (seq < 40) write()
  await settled()
  const root = box.querySelector('.oa-chat')!.shadowRoot!.querySelector<HTMLElement>('.transcript')!
  root.scrollTop -= 900
  await settled()
  const top = (node: Element) => node.getBoundingClientRect().top - root.getBoundingClientRect().top
  const paragraphs = () => [...root.querySelectorAll('.markdown p')]
  const index = paragraphs().findIndex(node => top(node) >= 0)
  const before = top(paragraphs()[index]!)

  box.remove()
  if (how !== 'neverTold') content.onHide()
  if (how === 'written') write()
  await settled()
  write()
  // The model tells its view in the same task, so the frame draws the reply before it comes to what onShow asks for.
  for (let i = 0; i < 20; i++) await Promise.resolve()
  document.body.append(box)
  const isShown = how === 'written' || how === 'quiet'
  if (isShown) content.onShow()
  await settled()
  const moved = top(paragraphs()[index]!) - before
  if (!isShown) content.onShow()
  await settled()
  const later = top(paragraphs()[index]!) - before
  for (let i = 0; i < 6; i++) {
    write()
    root.scrollTop -= 50
    await frame()
  }
  await settled()
  return { index, moved, later, scrolled: top(paragraphs()[index]!) - before - later }
}

/** The tab is left and comes back while a long conversation is still being drawn upwards. */
export async function backWhileFilling() {
  document.body.replaceChildren()
  const thread = view()
  const { root } = thread
  const { host } = root.getRootNode() as ShadowRoot
  const all = entries(talk(1500))
  thread.update(state({ pages: [page(all)] }))
  await frame()
  root.scrollTop -= 700
  await frame()
  const top = (node: Element) => node.getBoundingClientRect().top - root.getBoundingClientRect().top
  const seen = thread.rows().find(row => top(row) >= 0)!
  const before = top(seen)
  const drawn = thread.rows().length
  host.remove()
  await frame()
  await frame()
  document.body.append(host)
  requestAnimationFrame(() => thread.restore())
  while (thread.rows().length < all.length) await frame()
  await settled()
  return { isFilling: drawn < all.length, moved: top(seen) - before }
}

/**
 * A long reply is read in its middle as it is finished, which puts a line above it.
 *
 * @param how Whether its tab is left meanwhile, the user has scrolled to the place, or the view has been opened at it.
 */
export async function finishedWhileRead(how: 'left' | 'scrolled' | 'placed') {
  document.body.replaceChildren()
  const all = entries(talk(20))
  const text = Array.from({ length: 40 }, (_, i) => '第 ' + i + ' 段，' + '一段正文。'.repeat(12)).join('\n\n')
  const long = { ...entry(all.length + 1, { type: 'assistant_message', messageId: 'long', text }), turnId: 'long' }
  const thread = view(document.body, how === 'placed' ? { row: 'one/' + long.seqStart, offset: -900 } : undefined)
  const { root } = thread
  const { host } = root.getRootNode() as ShadowRoot
  const pages = [page([...all, long])]
  thread.update(state({ pages, running: true, turnId: 'long' }))
  await settled()
  if (how !== 'placed') root.scrollTop -= 900
  await settled()
  const lines = () => thread.column.querySelectorAll('.summary').length
  const line = [...thread.column.querySelectorAll('.markdown p')].find(node => node.getBoundingClientRect().top >= root.getBoundingClientRect().top)!
  const top = () => line.getBoundingClientRect().top - root.getBoundingClientRect().top
  const before = { top: top(), lines: lines() }
  if (how === 'left') host.remove()
  thread.update(state({ pages, ended: { long: ended('completed', 'long') } }))
  await frame()
  if (how === 'left') {
    document.body.append(host)
    thread.restore()
  }
  await settled()
  return { moved: top() - before.top, added: lines() - before.lines }
}

/** The row being read is taken back while its tab is left. */
export async function goneWhileLeft() {
  document.body.replaceChildren()
  const all = entries([...talk(20), { type: 'assistant_message', messageId: 'long', text: '一段正文。\n\n'.repeat(60) }, ...talk(20)])
  const thread = view()
  const { root } = thread
  const { host } = root.getRootNode() as ShadowRoot
  thread.update(state({ pages: [page(all)] }))
  while (thread.rows().length < all.length) await frame()
  await settled()
  const top = (row: Element) => row.getBoundingClientRect().top - root.getBoundingClientRect().top
  root.scrollTop += top(thread.rows()[80]!) + 500
  await settled()
  const before = top(thread.rows()[80]!)
  host.remove()
  thread.update(state({ pages: [page(all.filter((_, i) => i !== 80))] }))
  document.body.append(host)
  thread.restore()
  await settled()
  return { before, count: thread.rows().length, next: top(thread.rows()[80]!) }
}

/** A conversation whose view can be left and opened again, with the user turning the wheel on it. */
export function reader(turns: number, { reading, from = 0, serve = 'page' }: {
  reading?: ReadingPosition
  from?: number
  serve?: 'page' | 'error' | 'nothing'
} = {}) {
  document.body.replaceChildren()
  const all = entries(talk(turns))
  let start = from
  let pages = [page(all.slice(start), { hasOlder: start > 0 })]
  let arrived: LiveItem[] = []
  let older: ChatState['timeline']['older'] = { loading: false, error: null }
  let asked = 0
  const update = () => thread.update(state({ pages, live: arrived, running: true, older }))
  async function loadOlder() {
    asked++
    older = { loading: true, error: null }
    // The model tells its views after the scroll event is over.
    await frame()
    update()
    await frame()
    older = { loading: false, error: serve === 'error' ? { name: 'Error', message: '读历史失败' } : null }
    if (serve === 'page') {
      const before = Math.max(0, start - 40)
      pages = [page(all.slice(before, start), { hasOlder: before > 0 }), ...pages]
      start = before
    }
    update()
  }
  const thread = view(document.body, reading, () => { void loadOlder() })
  update()
  const { root } = thread
  return {
    reads: thread.reads, dispose: thread.dispose, toEndNow: thread.toEnd,
    async settled() {
      while (thread.rows().length < all.length - start) await frame()
      await settled()
    },
    /** How far the first row in view moves at most, from one frame to the next, while nobody scrolls and until `done`. */
    async drift(done: () => boolean) {
      const top = () => root.getBoundingClientRect().top
      const seen = thread.rows().find(row => row.getBoundingClientRect().bottom > top())!
      const at = seen.getBoundingClientRect().top
      let most = 0
      for (let i = 0; i < 120 && !done(); i++) {
        await frame()
        most = Math.max(most, Math.abs(seen.getBoundingClientRect().top - at))
      }
      return most
    },
    scrollTo(top: number) { root.scrollTop = top },
    /** A jump of the browser. The part it brings into view can say so before the scroll event comes. */
    jump(row: string) {
      const node = thread.rows()[Number(row.slice(row.indexOf('/') + 1)) - 1 - start]!
      node.scrollIntoView({ block: 'center' })
      node.parentElement!.dispatchEvent(new ContentVisibilityAutoStateChangeEvent('contentvisibilityautostatechange', { skipped: false, bubbles: true }))
    },
    /** The same between what else runs in one frame, where the view hears of the part before it hears of the scrolling. */
    async jumpWithinFrame(row: string) {
      await frame()
      const node = thread.rows()[Number(row.slice(row.indexOf('/') + 1)) - 1 - start]!
      node.parentElement!.dispatchEvent(new ContentVisibilityAutoStateChangeEvent('contentvisibilityautostatechange', { skipped: false, bubbles: true }))
      requestAnimationFrame(() => { node.scrollIntoView({ block: 'center' }) })
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    show(row: string) { thread.rows()[Number(row.slice(row.indexOf('/') + 1)) - 1 - start]!.scrollIntoView({ block: 'center' }) },
    /** Take the card off the screen or bring it back. */
    move(left: number) {
      const { host } = root.getRootNode() as ShadowRoot
      Object.assign((host as HTMLElement).style, { position: 'fixed', left: left + 'px', top: '0' })
    },
    asked: () => asked, count: () => thread.rows().length, serve(next: typeof serve) { serve = next },
    texts: () => thread.rows().map(row => row.textContent),
    place(row: string) {
      const index = Number(row.slice(row.indexOf('/') + 1)) - 1 - start
      return thread.rows()[index]!.getBoundingClientRect().top - root.getBoundingClientRect().top
    },
    toEnd: () => root.scrollHeight - root.clientHeight - root.scrollTop,
    say() {
      arrived = [...arrived, live({ ...entry(all.length + 1 + arrived.length,
        { type: 'assistant_message', messageId: 'new', text: '又来一段。\n\n' }), turnId: 'new' })]
      update()
    },
    size(width: number, height: number) {
      const host = root.getRootNode() as ShadowRoot
      Object.assign((host.host as HTMLElement).style, { width: width + 'px', height: height + 'px' })
      thread.restore()
    },
    /** Per frame until everything is drawn: how many rows there are and where the first one in view stood at the start. */
    async filling() {
      const opening = thread.rows().length
      await frame()
      const seen = thread.rows().find(row => row.getBoundingClientRect().bottom > root.getBoundingClientRect().top)!
      const steps: { rows: number; top: number }[] = []
      for (let i = 0; i < 400 && thread.rows().length < all.length - from; i++) {
        steps.push({ rows: thread.rows().length, top: seen.getBoundingClientRect().top })
        await frame()
      }
      return { opening, steps }
    },
    /** Frames until the view holds still. */
    async frames() {
      let count = 0
      let still = 0
      for (let top = root.scrollTop; still < 3 && count < 60; count++) {
        await frame()
        still = root.scrollTop === top ? still + 1 : 0
        top = root.scrollTop
      }
      return count - still
    },
  }
}

/** Many pictures, looked at from the end to the start and back. */
export async function manyPictures(count: number) {
  document.body.replaceChildren()
  const source = document.createElement('canvas')
  Object.assign(source, { width: 1200, height: 900 })
  source.getContext('2d')!.fillRect(0, 0, 1200, 900)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const reads: string[] = []
  const actions = { async readImage({ src }: { src: string }) {
    reads.push(src)
    return { bytes, mime: 'image/png', kind: 'image', path: '', size: bytes.length, modifiedAt: '' }
  } } as unknown as RowContext['actions']
  const all = entries(Array.from({ length: count }, (_, i): AgentTimelineItem => ({ type: 'assistant_message', messageId: 'p' + i, text: '![图](p' + i + '.png)' })))
  const thread = view(document.body, undefined, undefined, { actions })
  thread.update(state({ pages: [page(all)] }))
  while (thread.rows().length < count) await frame()
  /** Every picture that still has pixels, and the number of all that were ever drawn. */
  async function look(top: number) {
    thread.root.scrollTop = top
    await settled()
    await settled()
    const drawn = [...thread.column.querySelectorAll('canvas')]
    const held = drawn.filter(canvas => canvas.width > 0)
    const { top: edge, bottom } = thread.root.getBoundingClientRect()
    const seen = thread.rows().filter((row) => {
      const box = row.getBoundingClientRect()
      return box.bottom > edge && box.top < bottom
    })
    return { held: held.length, drawn: drawn.length, isSeenHeld: seen.every(row => (row.querySelector('canvas')?.width ?? 0) > 0) }
  }
  const end = thread.root.scrollHeight
  const looks = [await look(end)]
  for (let i = 1; i <= 8; i++) looks.push(await look(end * (1 - i / 8)))
  const heights = new Set([...thread.column.querySelectorAll('canvas')].map(canvas => canvas.clientHeight))
  reads.length = 0
  looks.push(await look(thread.root.scrollHeight))
  return { looks, heights: [...heights], isReadAgain: reads.includes('p' + (count - 1) + '.png') }
}

/** Pictures whose reading is told to end when and how the test says. */
async function heldPictures(names: string[], reading?: ReadingPosition) {
  document.body.replaceChildren()
  const source = Object.assign(document.createElement('canvas'), { width: 1200, height: 900 })
  source.getContext('2d')!.fillRect(0, 0, 1200, 900)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const reads: { src: string; end(code?: string): void }[] = []
  const actions = { readImage: ({ src }: { src: string }) => new Promise((resolve, reject) => {
    reads.push({ src, end(code) {
      if (code) reject(Object.assign(new Error(code), { code }))
      else resolve({ bytes, mime: 'image/png', kind: 'image', path: '', size: bytes.length, modifiedAt: '' })
    } })
  }) } as unknown as RowContext['actions']
  const all = entries([...talk(20), ...names.map((name): AgentTimelineItem => ({ type: 'assistant_message', messageId: name, text: '![图](' + name + ')' })),
    { type: 'user_message', text: '看完了' }])
  const thread = view(document.body, reading, undefined, { actions })
  thread.update(state({ pages: [page(all)] }))
  while (thread.rows().length < all.length) await frame()
  await settled()
  return { thread, reads, drawn: () => [...thread.column.querySelectorAll('canvas')].filter(canvas => canvas.width > 0).length }
}

/** How often a picture was read after each thing that happened. */
export async function brokenPictures() {
  const { thread, reads, drawn } = await heldPictures(['a.png'])
  const { root } = thread
  const counts: Record<string, number> = {}
  const note = async (what: string) => {
    await settled()
    counts[what] = reads.length
  }
  const away = async () => {
    root.scrollTop = 0
    await settled()
    root.scrollTop = root.scrollHeight
  }
  await note('打开')
  reads.at(-1)!.end('oa:error.disconnected')
  await note('断了')
  thread.reconnected()
  await note('连上了')
  thread.reconnected()
  await note('读着时又连上一次')
  reads.at(-1)!.end('oa:error.disconnected')
  await note('那次读断了')
  reads.at(-1)!.end('oa:error.disconnected')
  await settled()
  root.scrollTop = 0
  await settled()
  thread.reconnected()
  await note('滚远了才连上')
  root.scrollTop = root.scrollHeight
  await note('再滚回来')
  reads.at(-1)!.end('oa:error.not-found')
  await settled()
  thread.reconnected()
  await away()
  await note('真没了')
  return { counts, drawn: drawn() }
}

/** The large image is opened while the small one is read again. */
export async function openedWhileRead() {
  const { thread, reads } = await heldPictures(['a.png'])
  const { root } = thread
  reads.at(-1)!.end()
  await settled()
  root.scrollTop = 0
  await settled()
  root.scrollTop = root.scrollHeight
  await settled()
  const button = thread.column.querySelector<HTMLElement>('.attachment-image')!
  button.focus()
  button.click()
  const [small, large] = reads.slice(-2)
  small!.end()
  await settled()
  const dialog = (root.getRootNode() as ShadowRoot).querySelector('dialog')
  const isOpen = !!dialog?.open
  large!.end()
  await settled()
  const isLargeSeen = !!dialog?.querySelector('canvas')
  dialog?.close()
  await settled()
  return { isOpen, isLargeSeen, isFocused: (root.getRootNode() as ShadowRoot).activeElement === button, isSmallSeen: button.querySelector('canvas')!.width > 0 }
}

/** The large image is open while the text beside the small one goes on, and then so far that the small one leaves the view. */
export async function openedWhileWriting() {
  document.body.replaceChildren()
  const source = Object.assign(document.createElement('canvas'), { width: 1200, height: 900 })
  source.getContext('2d')!.fillRect(0, 0, 1200, 900)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const actions = { readImage: async () => ({ bytes, mime: 'image/png', kind: 'image', path: '', size: bytes.length, modifiedAt: '' }) }
  const thread = view(document.body, undefined, undefined, { actions: actions as unknown as RowContext['actions'] })
  const shadow = thread.root.getRootNode() as ShadowRoot
  const write = async (text: string) => {
    thread.update(state({ pages: [page(entries([...talk(3), { type: 'assistant_message', messageId: 'x', text: '看图 ![图](a.png)' + text }]))] }))
    await settled()
    await settled()
  }
  await write('')
  const button = thread.column.querySelector<HTMLElement>('.attachment-image')!
  button.focus()
  button.click()
  await settled()
  return {
    write,
    look() {
      const dialog = shadow.querySelector('dialog')
      return { isAbove: !!dialog?.matches(':modal'), isLargeSeen: !!dialog?.querySelector('canvas'),
        isSmallHeld: button.querySelector('canvas')!.width > 0, isFocused: shadow.activeElement === button }
    },
  }
}

/** The large image is open as its tab is left, which takes the view out of the page, or as its card leaves the screen. */
export async function hiddenWhileEnlarged(isTaken: boolean) {
  document.body.replaceChildren()
  const f = fixture()
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  const box = document.createElement('div')
  box.style.cssText = 'width:440px;height:400px'
  document.body.append(box)
  const source = Object.assign(document.createElement('canvas'), { width: 400, height: 300 })
  source.getContext('2d')!.fillRect(0, 0, 400, 300)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chat = {
    readPreferences: () => new PluginFeed(() => {}),
    readImage: async () => ({ bytes, mime: 'image/png', kind: 'image', path: '', size: bytes.length, modifiedAt: '' }),
  }
  const content = mountChatContent(box, model, { onRead() {}, onReconnect() {}, chat: chat as unknown as NonNullable<RowContext['actions']> })
  feed.live(1, { type: 'assistant_message', messageId: 'a', text: '![图](a.png)' })
  await settled()
  await settled()
  const shadow = box.querySelector('.oa-chat')!.shadowRoot!
  const button = shadow.querySelector<HTMLElement>('.attachment-image')!
  const dialogs = () => [...shadow.querySelectorAll('dialog')].map(dialog => dialog.matches(':modal'))
  button.focus()
  button.click()
  await settled()
  const before = dialogs()
  if (isTaken) box.remove()
  content.onHide()
  await settled()
  const hidden = dialogs()
  if (isTaken) document.body.append(box)
  content.onShow()
  await settled()
  const shown = dialogs()
  const isFocused = shadow.activeElement === button
  button.click()
  await settled()
  return { before, hidden, shown, isFocused, again: dialogs() }
}

/** Pictures take their room long after the view came to rest. */
export async function latePictures() {
  const atEnd = await heldPictures(['a.png'])
  for (const { end } of atEnd.reads) end()
  await settled()
  const { root } = atEnd.thread
  const toEnd = root.scrollHeight - root.clientHeight - root.scrollTop
  const row = 'one/82'
  const placed = await heldPictures(['a.png', 'b.png'], { row, offset: 100 })
  for (const { end } of placed.reads) end()
  await settled()
  const top = placed.thread.rows()[81]!.getBoundingClientRect().top - placed.thread.root.getBoundingClientRect().top
  return { toEnd, top, drawn: placed.drawn() }
}

/** A conversation with pictures at its two ends, and what the page asks the host for. */
export async function pictures(width = 440) {
  document.body.replaceChildren()
  const source = document.createElement('canvas')
  Object.assign(source, { width: 1200, height: 900 })
  source.getContext('2d')!.fillRect(0, 0, 1200, 900)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const reads: unknown[] = []
  const actions = {
    async openUrl() {},
    async readImage(ref: { src?: string; attachmentId?: string }) {
      reads.push(ref)
      const name = ref.src ?? ref.attachmentId!
      if (name.includes('gone')) throw Object.assign(new Error('图片不在了'), { code: 'oa:error.not-found' })
      if (name.includes('odd')) throw Object.assign(new Error('Access denied'), { code: 'oa:error.forbidden' })
      return { bytes, mime: 'image/png', kind: 'image', path: '', size: bytes.length, modifiedAt: '' }
    },
  } as unknown as RowContext['actions']
  const image = (id: string) => ({ type: 'uploaded_file' as const, role: 'image' as const, id, fileName: id + '.png', mimeType: 'image/png', size: 1, path: '/' + id })
  const all = entries([
    { type: 'user_message', text: '看这两张', images: [image('sent'), image('gone')] }, ...talk(30),
    { type: 'user_message', text: '画一张', images: [image('last')] },
    { type: 'assistant_message', messageId: 'drawn', text: '画好了\n\n![新图](file:///tmp/a%20b.png)\n\n![没了](gone.png) ![怪](odd.png) ![网上的](https://site.test/x.png) [![连着](in.png)](https://site.test)' },
  ])
  const thread = view(document.body, undefined, undefined, { actions })
  ;(thread.root.getRootNode() as ShadowRoot).host.setAttribute('style', 'display:flex;flex-direction:column;height:400px;width:' + width + 'px')
  let live: LiveItem[] = []
  const update = () => thread.update(state({ pages: [page(all)], live, running: true }))
  update()
  await settled()
  await settled()
  const last = thread.rows().at(-1)!
  // Pictures side by side are read in no order.
  const seen = reads.splice(0).map(ref => JSON.stringify(ref)).sort()
  const toEnd = thread.root.scrollHeight - thread.root.clientHeight - thread.root.scrollTop
  const text = last.querySelector('.markdown')!.textContent
  const canvas = last.querySelector('canvas')!
  const box = canvas.getBoundingClientRect()
  live = [liveOf(all.at(-1)!, all.length + 1, ' 接着写')]
  update()
  await settled()
  const isKept = thread.rows().at(-1)!.querySelector('canvas') === canvas
  const again = reads.splice(0)
  thread.root.scrollTop = 0
  await settled()
  await settled()
  const first = thread.rows()[0]!.querySelector('.sent-files')!
  return { seen, toEnd, text, size: [Math.round(box.width), Math.round(box.height)], isKept, again, above: reads.map(ref => JSON.stringify(ref)).sort(), sent: first.textContent, count: first.querySelectorAll('canvas').length }
}
const liveOf = (row: Entry, seq: number, text: string) => live({ ...entry(seq, { type: 'assistant_message', messageId: 'drawn', text }), turnId: row.turnId })
