import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Directory } from '@openatelier/agent-contracts/host'
import type {
  AgentId, ConversationFrame, Cursor, HostId, IndexFrame, ItemId, MessageId, RequestId, Row, SessionEntry, TaskId, TurnId,
} from '@openatelier/agent-contracts/public'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { Feed } from '../../agent-directory/tests/provider.ts'
import { Notifications } from '../src/notifications.ts'

const hostId = brandString<HostId>('host')
const parent: SessionEntry = {
  ref: { id: brandString<OaSessionId>('parent'), hostId }, title: 'P', status: 'idle', cwd: '/tmp', updatedAt: 0, unread: false,
  reachable: true, archived: false, recovery: 'ready', actions: ['steer'], agentId: brandString<AgentId>('codex'),
}
const child = { ...parent, title: 'Child', ref: { id: brandString<OaSessionId>('child'), hostId }, parent: parent.ref }
const cursor = brandString<Cursor>('cursor')
const turn = brandString<TurnId>('task')
const item = (order: number, content: Row['item']): Row => ({ turn, id: brandString<ItemId>(String(order)), order, item: content })
const message = (messageId: MessageId) => item(0, {
  kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: 'work' } },
})
const answer = item(1, {
  kind: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: brandString<MessageId>('reply'), content: { type: 'text', text: 'answer' } },
})
const idle = { cursor, kind: 'state', state: { turn: null } } as const

afterEach(() => { vi.useRealTimers() })

function setup(root: string) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  mkdirSync(join(root, 'oa'), { recursive: true })
  const history = new Feed<ConversationFrame>()
  const nested = new Feed<ConversationFrame>()
  const index = new Feed<IndexFrame>()
  const rows: SessionEntry[] = [parent, child]
  const send = vi.fn<Directory['delegation']['send']>((_ref, input) => Promise.resolve({
    operationId: input.operationId, messageId: input.reservedId ?? brandString<MessageId>('update'), status: 'accepted',
  }))
  const accepted = vi.fn(() => false)
  const make = () => new Notifications(root, {
    index: { list: () => Promise.resolve(rows), follow: (_query, signal) => index.read(signal, { kind: 'baseline', entries: rows }) },
    delegation: { send, accepted },
    conversation: { follow: (ref, _from, signal) => (ref.id === child.ref.id ? history : nested).read(signal) },
  }, hostId)
  const upsert = (row: Row) => { history.push({ cursor, kind: 'upsert', row }) }
  return { make, history, nested, index, send, accepted, rows, upsert }
}

it.for(['finished', 'errored', 'cancelled', 'archived', 'detached', 'parent archived'])('settles only the delegated turn when %s', async (reason, context) => {
  const { history, make, send, rows, upsert, index } = setup(isolation(context).env.OA_DATA_ROOT)
  const tasks = make()
  try {
    const sent = await tasks.send(parent.ref, child.ref, 'work')
    history.push(idle)
    upsert(message(brandString<MessageId>('user')))
    history.push(idle)
    upsert(message(sent.messageId))
    upsert(answer)
    if (reason === 'cancelled') upsert(item(2, { kind: 'turn-end', reason }))
    if (reason === 'errored') upsert(item(2, { kind: 'error', code: 'turn-failed', message: 'broken' }))
    if (reason === 'archived') rows[1] = { ...child, archived: true }
    if (reason === 'parent archived') rows[0] = { ...parent, archived: true }
    if (reason === 'detached') rows[1] = { ...parent, ref: child.ref }
    index.push({ kind: 'baseline', entries: rows })
    history.push(idle)
    if (reason === 'finished') await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    if (reason === 'finished' || reason === 'errored') {
      expect(send).toHaveBeenCalledTimes(2)
      const text = JSON.stringify(send.mock.calls[1]?.[1])
      expect(text).toContain(reason)
      expect(text).toContain('answer')
      if (reason === 'errored') expect(text).toContain('broken')
    } else expect(send).toHaveBeenCalledOnce()
  } finally { tasks.close() }
})

it('reports pending input once and resumes the same task across Host restarts', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const { history, make, send, upsert } = setup(root)
  const path = join(root, 'oa/delegations.json')
  let tasks = make()
  try {
    const sent = await tasks.send(parent.ref, child.ref, 'work')
    expect(statSync(path).mode & 0o777).toBe(0o600)
    upsert(message(sent.messageId))
    const requests = [{ kind: 'question' as const, requestId: brandString<RequestId>('ask'), questions: [] }]
    history.push({ cursor, kind: 'pending', requests })
    history.push({ cursor, kind: 'pending', requests })
    await vi.waitFor(() => { expect(readFileSync(path, 'utf8')).toContain('"toldNeedsInput":true') })
    tasks.close()
    tasks = make()
    await tasks.start()
    await vi.waitFor(() => { expect(history.size).toBe(1) })
    history.push({ cursor, kind: 'baseline', page: { state: { turn: { id: turn } }, pending: requests, rows: [message(sent.messageId)], hasEarlier: false } })
    history.push({ cursor, kind: 'pending', requests: [] })
    upsert(answer)
    history.push(idle)
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(readFileSync(path, 'utf8')).toBe('[]') })
    expect(send).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(send.mock.calls[1])).toContain('needs-user')
    expect(JSON.stringify(send.mock.calls[2])).toContain('finished')
  } finally { tasks.close() }
})

it('reports an interrupted child once when a Host restart leaves only a partial reply', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const { history, make, send, rows } = setup(root)
  const tasks = make()
  const sent = await tasks.send(parent.ref, child.ref, 'work')
  tasks.close()
  rows[1] = { ...child, status: 'closed', recovery: 'requires-resume' }
  const restored = make()
  try {
    await restored.start()
    await vi.waitFor(() => { expect(history.size).toBe(1) })
    history.push({ cursor, kind: 'baseline', page: { state: { turn: null }, pending: [], rows: [message(sent.messageId), answer], hasEarlier: false } })
    await vi.waitFor(() => { expect(restored.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls[1])).toContain('errored')
    expect(JSON.stringify(send.mock.calls[1])).toContain('answer')
  } finally { restored.close() }
})

it('replays an unknown delivery unchanged after a rename and a parent turn ending', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const { history, rows, make, send, upsert } = setup(root)
  rows[0] = { ...parent, status: 'running' }
  let tasks = make()
  try {
    const sent = await tasks.send(parent.ref, child.ref, 'work')
    send.mockImplementationOnce((_ref, input) => Promise.resolve({
      operationId: input.operationId, messageId: brandString<MessageId>('update'), status: 'unknown',
    }))
    upsert(message(sent.messageId))
    upsert(answer)
    history.push(idle)
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(2) })
    const first = send.mock.calls[1]?.[1]
    expect(first?.whenBusy).toBe('steer')
    tasks.close()
    rows[0] = parent
    rows[1] = { ...child, title: 'Renamed' }
    tasks = make()
    await tasks.start()
    await vi.waitFor(() => { expect(history.size === 1 || send.mock.calls.length === 3).toBe(true) })
    history.push({ cursor, kind: 'baseline', page: { rows: [message(sent.messageId), answer], state: { turn: null }, pending: [], hasEarlier: false } })
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(3) })
    expect(send.mock.calls[2]?.[1]).toEqual(first)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
  } finally { tasks.close() }
})

const nextTurn = brandString<TurnId>('next')
const finalReply = { ...answer, id: brandString<ItemId>('final'), order: 3, turn: nextTurn, item: {
  kind: 'update', update: {
    sessionUpdate: 'agent_message_chunk', messageId: brandString<MessageId>('latest'), content: { type: 'text', text: 'final result' },
  },
} } as const

it('discards a stale reply when background work wakes another turn within three seconds', async (context) => {
  const { make, history, send, upsert } = setup(isolation(context).env.OA_DATA_ROOT)
  const tasks = make()
  try {
    const requested = await tasks.send(parent.ref, child.ref, 'work')
    const running = { id: brandString<TaskId>('task'), title: 'work', kind: 'command' as const, status: 'running' as const, actions: [], detail: '' }
    const state = { turn: { id: turn }, tasks: [running] }
    history.push({ cursor, kind: 'baseline', page: { rows: [message(requested.messageId)], pending: [], hasEarlier: false, state } })
    history.push({ cursor, kind: 'state', state: { tasks: [] } })
    upsert(answer)
    history.push(idle)
    await vi.advanceTimersByTimeAsync(2_999)
    history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
    await vi.advanceTimersByTimeAsync(1)
    upsert(finalReply)
    history.push(idle)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(send).toHaveBeenCalledOnce()
    history.push({ cursor, kind: 'state', state: { tasks: [] } })
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls[1])).toContain('final result')
  } finally { tasks.close() }
})

it.for(['command', 'subagent', 'follow-up'] as const)('waits for background work and the latest reply: %s', async (mode, context) => {
  const kind = mode === 'follow-up' ? 'command' : mode
  const { make, history, send } = setup(isolation(context).env.OA_DATA_ROOT)
  const tasks = make()
  try {
    const requested = await tasks.send(parent.ref, child.ref, 'work')
    const running = { id: brandString<TaskId>('task'), title: 'work', kind, status: 'running' as const, actions: [], detail: '' }
    const page = { rows: [message(requested.messageId), answer], pending: [], hasEarlier: false, state: { turn: null, tasks: [running] } }
    history.push({ cursor, kind: 'baseline', page })
    await new Promise(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledOnce()
    if (mode === 'follow-up') history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
    history.push({ cursor, kind: 'state', state: { tasks: [] } })
    if (mode === 'follow-up') {
      history.push({ cursor, kind: 'upsert', row: finalReply })
      history.push(idle)
    }
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls[1])).toContain(mode === 'follow-up' ? 'final result' : 'answer')
  } finally { tasks.close() }
})

it.for(['cancelled', 'finished'])('rechecks the child after its grandchild is %s', async (reason, context) => {
  const { make, rows, history, nested, send, upsert } = setup(isolation(context).env.OA_DATA_ROOT)
  const grandchild = { ...child, ref: { ...child.ref, id: brandString<OaSessionId>('grandchild') }, parent: child.ref }
  rows.push(grandchild)
  const tasks = make()
  try {
    const requested = await tasks.send(parent.ref, child.ref, 'work')
    const delegated = await tasks.send(child.ref, grandchild.ref, 'nested')
    upsert(message(requested.messageId))
    upsert(answer)
    history.push(idle)
    nested.push({ cursor, kind: 'upsert', row: message(delegated.messageId) })
    if (reason === 'cancelled') nested.push({ cursor, kind: 'upsert', row: item(2, { kind: 'turn-end', reason }) })
    else nested.push({ cursor, kind: 'upsert', row: answer })
    nested.push(idle)
    if (reason === 'finished') await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(tasks.waiting(grandchild.ref.id)).toBe(false) })
    if (reason === 'finished') {
      expect(send.mock.calls.filter(([ref]) => ref.id === parent.ref.id)).toHaveLength(0)
      history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
      upsert(finalReply)
      history.push(idle)
    }
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(reason === 'finished' ? 4 : 3)
    expect(send.mock.calls.at(-1)?.[0]).toEqual(parent.ref)
    expect(JSON.stringify(send.mock.calls.at(-1))).toContain(reason === 'finished' ? 'final result' : 'answer')
  } finally { tasks.close() }
})

it.for(['timeout', 'resume'])('waits for 30 continuous idle seconds after an empty turn: %s', async (mode, context) => {
  const { make, history, send, upsert } = setup(isolation(context).env.OA_DATA_ROOT)
  const tasks = make()
  try {
    const sent = await tasks.send(parent.ref, child.ref, 'work')
    upsert(message(sent.messageId))
    history.push(idle)
    await vi.advanceTimersByTimeAsync(29_999)
    expect(send).toHaveBeenCalledOnce()
    if (mode === 'resume') history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
    else history.push({ cursor, kind: 'state', state: { tasks: [] } })
    await vi.advanceTimersByTimeAsync(1)
    if (mode === 'resume') {
      upsert(finalReply)
      history.push(idle)
      await vi.advanceTimersByTimeAsync(3_000)
    }
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls[1])).toContain(mode === 'resume' ? 'final result' : 'no text reply')
  } finally { tasks.close() }
})

it.for(['finished', 'errored', 'interrupted'])('reports one %s result for all seen requests and keeps the queued request', async (mode, context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const { make, history, send, rows, upsert } = setup(root)
  const path = join(root, 'oa/delegations.json')
  let tasks = make()
  try {
    const first = await tasks.send(parent.ref, child.ref, 'first')
    const second = await tasks.send(parent.ref, child.ref, 'second')
    const queued = await tasks.send(parent.ref, child.ref, 'queued')
    const seen = [message(first.messageId), { ...message(second.messageId), id: brandString<ItemId>('second'), order: 1 }]
    if (mode === 'interrupted') {
      tasks.close()
      rows[1] = { ...child, status: 'closed', recovery: 'requires-resume' }
      tasks = make()
      await tasks.start()
      await vi.waitFor(() => { expect(history.size).toBeGreaterThan(0) })
      history.push({ cursor, kind: 'baseline', page: { state: { turn: null }, pending: [], rows: seen, hasEarlier: false } })
    } else {
      for (const row of seen) upsert(row)
      upsert({ ...answer, order: 2 })
      if (mode === 'errored') upsert(item(3, { kind: 'error', code: 'turn-failed', message: 'failed' }))
      history.push(idle)
    }
    if (mode === 'finished') await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([expect.objectContaining({ messageId: queued.messageId })]) })
    expect(send).toHaveBeenCalledTimes(4)
    expect(JSON.stringify(send.mock.calls[3])).toContain(mode === 'finished' ? 'finished' : 'errored')
    rows[1] = child
    history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
    upsert({ ...message(queued.messageId), id: brandString<ItemId>('queued'), order: 4, turn: nextTurn })
    upsert({ ...finalReply, order: 5 })
    history.push(idle)
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(send).toHaveBeenCalledTimes(5)
    expect(JSON.stringify(send.mock.calls[4])).toContain('final result')
  } finally { tasks.close() }
})

it('preserves reply characters and protects only the closing tag and the title attribute', async (context) => {
  const { make, rows, history, send, upsert } = setup(isolation(context).env.OA_DATA_ROOT)
  rows[1] = { ...child, title: 'A & "B"' }
  const tasks = make()
  try {
    const sent = await tasks.send(parent.ref, child.ref, 'inspect')
    upsert(message(sent.messageId))
    const text = '<b class="x">A&B</b> </openatelier-agent-update> tail'
    upsert(item(1, { kind: 'update', update: { ...finalReply.item.update, content: { type: 'text', text } } }))
    history.push(idle)
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(2) })
    const part = send.mock.calls[1]?.[1].prompt[0]
    const body = part?.type === 'text' ? part.text : ''
    expect(body).toContain('title="A &amp; &quot;B&quot;"')
    expect(body).toContain('<b class="x">A&B</b>')
    expect(body.match(/<\/openatelier-agent-update>/gu)).toHaveLength(1)
  } finally { tasks.close() }
})
