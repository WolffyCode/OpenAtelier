import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallBatch, Directory } from '@openatelier/agent-contracts/host'
import type { AgentId, HostId, IndexFrame, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Ledger } from '../src/host/ledger.ts'
import { Recorder } from '../src/host/recorder.ts'

const hostId = brandString<HostId>('host')
const entry = (id: string, updatedAt: number, more: Partial<SessionEntry> = {}): SessionEntry => ({
  ref: { hostId, id: brandString<OaSessionId>(id) }, agentId: brandString<AgentId>('claude-code'), title: 'Private title', cwd: '/private', updatedAt,
  archived: false, unread: false, reachable: true, status: 'idle', recovery: 'ready', actions: [], supplierId: brandString<SupplierId>('one'), ...more,
})
const calls = (mark: string, ...keys: string[]): CallBatch => ({
  mark, calls: keys.map(key => ({ key, at: 1, modelId: 'm', input: 1, cacheRead: 0, cacheWrite: 0, output: 0 })),
})

function setup(entries: SessionEntry[], ledger = new Ledger(':memory:'), pace = { settleMs: 0, liveMs: 40, retryMs: 30 }) {
  const frames: IndexFrame[] = [{ kind: 'baseline', entries: [...entries] }]
  let wake = () => {}
  const push = (frame: IndexFrame) => {
    frames.push(frame)
    wake()
  }
  const asked: [string, string | undefined][] = []
  const answers = new Map<string, (mark: string | undefined) => CallBatch | Error>()
  const directory = {
    index: {
      list: async () => entries,
      async *follow(_query: unknown, signal: AbortSignal) {
        signal.addEventListener('abort', () => { wake() })
        while (!signal.aborted) {
          const frame = frames.shift()
          if (frame) yield frame
          else await new Promise<void>((resolve) => { wake = resolve })
        }
      },
    },
    usage: {
      async *calls({ id }: SessionEntry['ref'], mark: string | undefined) {
        asked.push([id, mark])
        const answer = answers.get(id)?.(mark) ?? calls('end')
        if (answer instanceof Error) throw answer
        yield answer
      },
    },
  } as never as Pick<Directory, 'index' | 'usage'>
  const report = vi.fn()
  const recorder = new Recorder({ directory, hostId, ledger, report, rateOf: () => undefined }, pace)
  const ending = new AbortController()
  const start = () => {
    const running = recorder.run(ending.signal)
    onTestFinished(async () => {
      ending.abort()
      await running
    })
  }
  const counted = () => Object.fromEntries([...ledger.slots()].map(slot => [`${slot.session} ${ledger.houses.get(slot.house)!.house}`, slot.calls]))
  return { recorder, ledger, push, asked, answers, report, start, counted }
}

it('reads the earlier conversations once, the newest first, and tells how far it is', async () => {
  const at = setup([entry('old', 1), entry('new', 3), entry('away', 4, { reachable: false }), entry('middle', 2)])
  const progress: unknown[] = []
  at.recorder.subscribe(() => { progress.push(at.recorder.progress) })
  at.answers.set('away', () => Object.assign(new Error('gone'), { code: 'oa/offline' }))
  at.start()
  await vi.waitFor(() => { expect(at.ledger.note('filled')).toBeDefined() })
  expect(at.asked.map(([id]) => id).filter(id => id !== 'away')).toEqual(['new', 'middle', 'old'])
  expect(progress).toContainEqual({ done: 2, total: 3, reached: 2 })
  expect(at.recorder.progress).toBeUndefined()
  expect(at.report).not.toHaveBeenCalled()
  const again = setup([entry('old', 1), entry('new', 5)], at.ledger)
  again.start()
  await vi.waitFor(() => { expect(again.asked).toEqual([['new', 'end']]) })
  expect(again.recorder.progress).toBeUndefined()
})

it('reads a turn when it ended, now and then while it runs, and goes on from the mark', async () => {
  const at = setup([entry('s', 1)])
  at.answers.set('s', mark => (mark === undefined ? calls('1', 'a') : calls('2', 'a', 'b')))
  at.start()
  await vi.waitFor(() => { expect(at.asked).toHaveLength(1) })
  const started = Date.now()
  at.push({ kind: 'upsert', entry: entry('s', 2, { status: 'running' }) })
  at.push({ kind: 'upsert', entry: entry('s', 3, { status: 'running' }) })
  await vi.waitFor(() => { expect(at.asked).toEqual([['s', undefined], ['s', '1']]) })
  expect(Date.now() - started).toBeGreaterThanOrEqual(35)
  expect(at.counted()).toEqual({ 's claude-code/one': 2 })
  at.push({ kind: 'upsert', entry: entry('s', 3) })
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(at.asked).toHaveLength(2)
})

it('charges what was called before a change of the provider to the one before', async () => {
  const at = setup([entry('s', 1)])
  at.start()
  await vi.waitFor(() => { expect(at.asked).toHaveLength(1) })
  at.answers.set('s', () => calls('1', 'a'))
  at.push({ kind: 'upsert', entry: entry('s', 2, { status: 'running' }) })
  at.push({ kind: 'upsert', entry: entry('s', 3, { supplierId: brandString<SupplierId>('two') }) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1 }) })
  at.answers.set('s', () => calls('2', 'b'))
  at.push({ kind: 'upsert', entry: entry('s', 4, { supplierId: brandString<SupplierId>('two') }) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1, 's claude-code/two': 1 }) })
})

it('keeps what is missing until it can be read, and forgets it with the conversation', async () => {
  const at = setup([entry('s', 5), entry('t', 6)])
  let isBroken = true
  at.answers.set('s', () => (isBroken ? { ...calls('0'), gap: 'unreadable' } : calls('1', 'a')))
  at.start()
  await vi.waitFor(() => { expect(at.recorder.gaps()).toEqual(new Map([['claude-code', { kind: 'unreadable', since: 5 }]])) })
  isBroken = false
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(0) })
  expect(at.counted()).toEqual({ 's claude-code/one': 1 })
  isBroken = true
  at.push({ kind: 'upsert', entry: entry('s', 9) })
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(1) })
  at.push({ kind: 'remove', key: entry('s', 9).ref })
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(0) })
  // The numbers stay.
  expect(at.counted()).toEqual({ 's claude-code/one': 1 })
})

it('misses records only where a turn has just been', async () => {
  const at = setup([entry('s', 1)])
  at.answers.set('s', () => ({ ...calls('0'), gap: 'missing' }))
  at.start()
  await vi.waitFor(() => { expect(at.asked).toHaveLength(1) })
  await vi.waitFor(() => { expect(at.ledger.reading('s')?.seen).toBe(1) })
  expect(at.recorder.gaps().size).toBe(0)
  // It is set up, which is no turn.
  at.push({ kind: 'upsert', entry: entry('s', 2, { status: 'running' }) })
  at.push({ kind: 'upsert', entry: entry('s', 3) })
  await vi.waitFor(() => { expect(at.ledger.reading('s')?.seen).toBe(3) })
  expect(at.recorder.gaps().size).toBe(0)
  at.push({ kind: 'upsert', entry: entry('s', 4, { lastPromptAt: 4 }) })
  await vi.waitFor(() => { expect(at.recorder.gaps().get('claude-code')).toEqual({ kind: 'missing', since: 4 }) })
})

it('reads a conversation with a gap as soon as something new is in it', async () => {
  const at = setup([entry('s', 1)], undefined, { settleMs: 0, liveMs: 40, retryMs: 60_000 })
  at.answers.set('s', () => ({ ...calls('0'), gap: 'unreadable' }))
  at.start()
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(1) })
  at.answers.set('s', () => calls('1', 'a'))
  at.push({ kind: 'upsert', entry: entry('s', 2) })
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(0) })
})

it('reports a failure that does not pass by itself, and tries again', async () => {
  const at = setup([entry('s', 1)])
  let failures = 0
  at.answers.set('s', () => (failures++ < 1 ? new Error('disk') : calls('1', 'a')))
  at.start()
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1 }) })
  expect(at.report).toHaveBeenCalledOnce()
})
