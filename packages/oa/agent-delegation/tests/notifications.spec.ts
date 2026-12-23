import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Directory } from '@openatelier/agent-contracts/host'
import type {
  AgentId, ConversationFrame, Cursor, HostId, IndexFrame, ItemId, MessageId, RequestId, Row, SessionEntry, TaskId, TurnId,
} from '@openatelier/agent-contracts/public'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { Feed } from '../../agent-directory/tests/provider.ts'
import { Answer, Notifications } from '../src/notifications.ts'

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

function setup(root: string) {
  mkdirSync(join(root, 'oa'), { recursive: true })
  const history = new Feed<ConversationFrame>()
  const index = new Feed<IndexFrame>()
  const rows: SessionEntry[] = [parent, child]
  const send = vi.fn<Directory['delegation']['send']>((_ref, input) => Promise.resolve({
    operationId: input.operationId, messageId: input.reservedId ?? brandString<MessageId>('update'), status: 'accepted',
  }))
  const accepted = vi.fn(() => false)
  const make = () => new Notifications(root, {
    index: { list: () => Promise.resolve(rows), follow: (_query, signal) => index.read(signal, { kind: 'baseline', entries: rows }) },
    delegation: { send, accepted },
    conversation: { follow: (_ref, _from, signal) => history.read(signal) },
  }, hostId)
  const upsert = (row: Row) => { history.push({ cursor, kind: 'upsert', row }) }
  return { make, history, index, send, accepted, rows, upsert }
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

it.for(['empty', 'command', 'subagent'] as const)('waits past an %s turn for the final reply', (kind) => {
  const requested = brandString<MessageId>('asked')
  const watching = new Answer(requested)
  const tasks = kind === 'empty' ? [] : [{
    id: brandString<TaskId>('task'), title: 'work', kind, status: 'running' as const, actions: [], detail: '',
  }]
  const rows = kind === 'empty' ? [message(requested)] : [message(requested), answer]
  const page = { rows, pending: [], hasEarlier: false, state: { turn: null, tasks } }
  expect(watching.apply({ cursor, kind: 'baseline', page })).toBeUndefined()
  expect(watching.apply({ cursor, kind: 'state', state: { tasks: [] } })).toBeUndefined()
  watching.apply({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
  watching.apply({ cursor, kind: 'upsert', row: finalReply })
  expect(watching.apply(idle)).toBe('finished')
  expect(watching.text()).toBe('final result')
})

it('keeps the parent waiting for a grandchild and relays only the follow-up answer', async (context) => {
  const { make, rows, history, send, upsert } = setup(isolation(context).env.OA_DATA_ROOT)
  const grandchild = { ...child, ref: { ...child.ref, id: brandString<OaSessionId>('grandchild') }, parent: child.ref }
  rows.push(grandchild)
  const tasks = make()
  try {
    const requested = await tasks.send(parent.ref, child.ref, 'work')
    const delegated = await tasks.send(child.ref, grandchild.ref, 'nested')
    upsert(message(requested.messageId))
    upsert(answer)
    history.push(idle)
    await vi.waitFor(() => { expect(history.size).toBe(2) })
    const last = brandString<TurnId>('nested')
    upsert({ ...message(delegated.messageId), turn: last, id: brandString<ItemId>('nested'), order: 2 })
    upsert({ ...answer, turn: last, id: brandString<ItemId>('nested-result'), order: 3 })
    history.push(idle)
    await vi.waitFor(() => { expect(tasks.waiting(grandchild.ref.id)).toBe(false) })
    expect(send.mock.calls.filter(([ref]) => ref.id === parent.ref.id)).toHaveLength(0)
    history.push({ cursor, kind: 'state', state: { turn: { id: nextTurn } } })
    upsert({ ...finalReply, order: 4 })
    history.push(idle)
    await vi.waitFor(() => { expect(tasks.waiting(child.ref.id)).toBe(false) })
    expect(JSON.stringify(send.mock.calls.at(-1))).toContain('final result')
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
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(2) })
    const part = send.mock.calls[1]?.[1].prompt[0]
    const body = part?.type === 'text' ? part.text : ''
    expect(body).toContain('title="A &amp; &quot;B&quot;"')
    expect(body).toContain('<b class="x">A&B</b>')
    expect(body.match(/<\/openatelier-agent-update>/gu)).toHaveLength(1)
  } finally { tasks.close() }
})
