import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallBatch, Directory } from '@openatelier/agent-contracts/host'
import type { AgentId, HostId, IndexFrame, Segment, SegmentId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Ledger } from '../src/host/ledger.ts'
import { Recorder } from '../src/host/recorder.ts'

const hostId = brandString<HostId>('host')
type Stay = readonly [supplier: string, since: number]
const part = (id: string, agent: string, stays: readonly Stay[], more: Partial<Segment> = {}): Segment => ({
  id: brandString<SegmentId>(id), agentId: brandString<AgentId>(agent),
  suppliers: stays.map(([supplier, since]) => ({ supplierId: brandString<SupplierId>(supplier), since })), ...more,
})
/** A conversation with one segment of the same id, unless it is given others. It is with the agent of the last. */
const entry = (id: string, updatedAt: number, more: Partial<SessionEntry> = {}, segments = [part(id, 'claude-code', [['one', 0]])]): SessionEntry => ({
  ref: { hostId, id: brandString<OaSessionId>(id) }, agentId: segments.at(-1)!.agentId, title: 'Private title', cwd: '/private', updatedAt,
  archived: false, unread: false, reachable: true, status: 'idle', recovery: 'ready', actions: [],
  supplierId: segments.at(-1)!.suppliers.at(-1)!.supplierId, segments, ...more,
})
const callAt = (key: string, at: number) => ({ key, at, modelId: 'm', input: 1, cacheRead: 0, cacheWrite: 0, output: 0 })
const calls = (mark: string, ...keys: string[]): CallBatch => ({ mark, calls: keys.map(key => callAt(key, 1)) })

function setup(entries: SessionEntry[], ledger = new Ledger(':memory:'), pace = { settleMs: 0, liveMs: 40, retryMs: 30 }) {
  const frames: IndexFrame[] = [{ kind: 'baseline', entries: [...entries] }]
  let wake = () => {}
  const push = (frame: IndexFrame) => {
    frames.push(frame)
    wake()
  }
  const asked: [string, string | undefined][] = []
  const answers = new Map<string, (mark: string | undefined) => CallBatch | Error | Promise<CallBatch>>()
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
      async *calls(_ref: SessionEntry['ref'], id: SegmentId, mark: string | undefined) {
        asked.push([id, mark])
        const answer = await answers.get(id)?.(mark) ?? calls('end')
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
  const counted = () => {
    const found: Record<string, number> = {}
    for (const { session, house, calls: count } of ledger.slots()) {
      const name = `${session} ${ledger.houses.get(house)!.house}`
      found[name] = (found[name] ?? 0) + count
    }
    return found
  }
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

it('charges each call to the provider of its time, however late it is read', async () => {
  const at = setup([])
  at.start()
  // What went on while nothing was read; the first is of before the conversation was taken over.
  at.answers.set('s', () => ({ mark: '1', calls: [callAt('a', 1), callAt('b', 5), callAt('c', 9), callAt('d', 10), callAt('e', 12)] }))
  at.push({ kind: 'upsert', entry: entry('s', 12, {}, [part('s', 'claude-code', [['one', 4], ['two', 10]])]) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 3, 's claude-code/two': 2 }) })
})

it('knows a change of the provider that comes while it reads', async () => {
  const at = setup([])
  at.start()
  at.answers.set('s', async () => {
    at.push({ kind: 'upsert', entry: entry('s', 10, {}, [part('s', 'claude-code', [['one', 0], ['two', 5]])]) })
    await vi.waitFor(() => { expect(at.recorder.conversations?.get('s')?.updatedAt).toBe(10) })
    return { mark: '1', calls: [callAt('a', 4), callAt('b', 6)] }
  })
  at.push({ kind: 'upsert', entry: entry('s', 1) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1, 's claude-code/two': 1 }) })
})

it('reads each segment of a conversation that moved with its own mark and CLI, and an ended one no more once all of it was', async () => {
  const first = part('s/0', 'claude-code', [['official', 0]])
  const at = setup([entry('s', 1, { status: 'running' }, [first])], undefined, { settleMs: 0, liveMs: 60_000, retryMs: 30 })
  at.answers.set('s/0', mark => (mark === undefined ? calls('claude', 'a', 'b') : calls('claude')))
  at.answers.set('s/1', mark => (mark === undefined ? calls('codex', 'a') : calls('codex', 'c')))
  at.start()
  await vi.waitFor(() => { expect(at.recorder.conversations?.size).toBe(1) })
  // It moves before its last turn was read, to a CLI with a provider of the same id and calls of the same keys.
  const ended = { ...first, endedAt: 5 }
  const second = part('s/1', 'codex', [['official', 5]])
  at.push({ kind: 'upsert', entry: entry('s', 6, {}, [ended, second]) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/official': 2, 's codex/official': 1 }) })
  at.push({ kind: 'upsert', entry: entry('s', 7, {}, [ended, second]) })
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/official': 2, 's codex/official': 2 }) })
  expect(at.asked.toSorted()).toEqual([['s/0', undefined], ['s/1', undefined], ['s/1', 'codex']].toSorted())
  // Nor after the Host was started anew.
  const again = setup([entry('s', 8, {}, [ended, second])], at.ledger)
  again.start()
  await vi.waitFor(() => { expect(again.asked).toEqual([['s/1', 'codex']]) })
})

it('reads the rest of a segment that ended while the Host was away', async () => {
  const first = part('s/0', 'claude-code', [['one', 0]])
  const at = setup([entry('s', 1, {}, [first])])
  at.answers.set('s/0', () => calls('1', 'a'))
  at.start()
  await vi.waitFor(() => { expect(at.ledger.reading('s/0')?.seen).toBe(1) })
  const again = setup([entry('s', 9, {}, [{ ...first, endedAt: 4 }, part('s/1', 'codex', [['one', 4]])])], at.ledger)
  again.answers.set('s/0', () => calls('2', 'b'))
  again.start()
  await vi.waitFor(() => { expect(again.counted()).toEqual({ 's claude-code/one': 2 }) })
  expect(again.asked).toContainEqual(['s/0', '1'])
  await vi.waitFor(() => { expect(at.ledger.reading('s/0')?.seen).toBe(4) })
})

it('tells a gap of the CLI it is in, and goes on with the other segments meanwhile', async () => {
  const at = setup([entry('s', 9, {}, [part('s/0', 'claude-code', [['one', 0]], { endedAt: 5 }), part('s/1', 'codex', [['one', 5]])])])
  let isBroken = true
  at.answers.set('s/0', () => (isBroken ? { ...calls('0'), gap: 'forbidden' } : calls('1', 'a')))
  at.answers.set('s/1', () => calls('1', 'b'))
  at.start()
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's codex/one': 1 }) })
  await vi.waitFor(() => { expect(at.recorder.gaps()).toEqual(new Map([['claude-code', { kind: 'forbidden', since: 5 }]])) })
  isBroken = false
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1, 's codex/one': 1 }) })
  await vi.waitFor(() => { expect(at.recorder.gaps().size).toBe(0) })
})

it('waits for a CLI that is away without holding up the others', async () => {
  const at = setup([entry('s', 9, {}, [part('s/0', 'claude-code', [['one', 0]], { endedAt: 5 }), part('s/1', 'codex', [['one', 5]])])])
  let isAway = true
  at.answers.set('s/0', () => (isAway ? Object.assign(new Error('gone'), { code: 'oa/offline' }) : calls('1', 'a')))
  at.answers.set('s/1', () => calls('1', 'b'))
  at.start()
  await vi.waitFor(() => { expect(at.ledger.note('filled')).toBeDefined() })
  expect(at.counted()).toEqual({ 's codex/one': 1 })
  expect([at.recorder.gaps().size, at.report.mock.calls.length]).toEqual([0, 0])
  isAway = false
  await vi.waitFor(() => { expect(at.counted()).toEqual({ 's claude-code/one': 1, 's codex/one': 1 }) })
})

it('counts a conversation of several segments as one while it reads the earlier ones', async () => {
  const at = setup([
    entry('s', 9, {}, [part('s/0', 'claude-code', [['one', 0]], { endedAt: 5 }), part('s/1', 'codex', [['one', 5]])]), entry('t', 7),
  ])
  const progress: unknown[] = []
  at.recorder.subscribe(() => { progress.push(at.recorder.progress) })
  at.start()
  await vi.waitFor(() => { expect(at.ledger.note('filled')).toBeDefined() })
  expect(at.asked.map(([id]) => id)).toEqual(['s/1', 't', 's/0'])
  expect(progress).toContainEqual({ done: 1, total: 2, reached: 7 })
})

it('misses no records of a segment nobody said anything in', async () => {
  const first = part('s/0', 'claude-code', [['one', 0]], { lastPromptAt: 1 })
  const at = setup([entry('s', 1, {}, [first])])
  const missing = () => ({ ...calls('0'), gap: 'missing' as const })
  at.answers.set('s/1', missing)
  at.answers.set('s/2', missing)
  at.start()
  await vi.waitFor(() => { expect(at.asked).toHaveLength(1) })
  const ended = { ...first, endedAt: 5 }
  const silent = part('s/1', 'codex', [['one', 5]])
  at.push({ kind: 'upsert', entry: entry('s', 6, { lastPromptAt: 1 }, [ended, silent]) })
  await vi.waitFor(() => { expect(at.ledger.reading('s/1')?.seen).toBe(6) })
  const last = part('s/2', 'claude-code', [['one', 7]])
  at.push({ kind: 'upsert', entry: entry('s', 8, { lastPromptAt: 1 }, [ended, { ...silent, endedAt: 7 }, last]) })
  await vi.waitFor(() => { expect([at.ledger.reading('s/1')?.seen, at.ledger.reading('s/2')?.seen]).toEqual([7, 8]) })
  expect(at.recorder.gaps().size).toBe(0)
  // Once something was, they are.
  at.push({ kind: 'upsert', entry: entry('s', 9, {}, [ended, { ...silent, endedAt: 7 }, { ...last, lastPromptAt: 9 }]) })
  await vi.waitFor(() => { expect(at.recorder.gaps()).toEqual(new Map([['claude-code', { kind: 'missing', since: 9 }]])) })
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
  at.push({ kind: 'upsert', entry: entry('s', 4, {}, [part('s', 'claude-code', [['one', 0]], { lastPromptAt: 4 })]) })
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
