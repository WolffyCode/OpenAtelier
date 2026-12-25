/** A conversation that went from Claude Code to Codex and back, counted from files as both write them, with made-up numbers. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Directory } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentId, HostId, Segment, SegmentId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, onTestFinished, vi } from 'vitest'
import { callsOf as claudeCallsOf } from '../../agent-claude/src/calls.ts'
import { callsOf as codexCallsOf } from '../../agent-codex/src/calls.ts'
import { Ledger } from '../src/host/ledger.ts'
import { Recorder } from '../src/host/recorder.ts'
import { totalOf } from '../src/types.ts'

const hostId = brandString<HostId>('host')
const minute = (count: number) => Date.parse('2026-12-23T09:00:00.000Z') + count * 60_000
const at = (count: number) => new Date(minute(count)).toISOString()
type Tokens = readonly [input: number, cached: number, output: number]

const claudeLine = (id: string, when: number, [input, cached, output]: Tokens) => JSON.stringify({
  type: 'assistant', timestamp: at(when), requestId: `req_${id}`,
  message: {
    id, model: 'claude-opus-5-6', role: 'assistant', content: [],
    usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: cached, output_tokens: output },
  },
}) + '\n'
const codexLine = (when: number, type: string, payload: object) => JSON.stringify({ timestamp: at(when), type, payload }) + '\n'
const codexCount = (when: number, total: Tokens, last: Tokens) => {
  const usage = ([input, cached, output]: Tokens) => ({
    input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output,
  })
  return codexLine(when, 'event_msg', { type: 'token_count', info: { total_token_usage: usage(total), last_token_usage: usage(last) } })
}

const [first, back] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
/** Made on 2026-12-23. */
const thread = '01a2a225-0d2a-7e90-a46c-c5fd4129a2d2'

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'oa-moved-'))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const official = brandString<SupplierId>('official')
  const segment = (index: number, agent: string, since: number, more: Partial<Segment> = {}): Segment => ({
    id: brandString<SegmentId>(`s/${String(index)}`), agentId: brandString<AgentId>(agent), suppliers: [{ supplierId: official, since: minute(since) }], ...more,
  })
  const segments = [
    segment(0, 'claude-code', 0, { endedAt: minute(10) }), segment(1, 'codex', 10, { endedAt: minute(20) }),
    {
      ...segment(2, 'claude-code', 20),
      suppliers: [{ supplierId: official, since: minute(20) }, { supplierId: brandString<SupplierId>('work'), since: minute(25) }],
    },
  ]
  const entry: SessionEntry = {
    ref: { hostId, id: brandString<OaSessionId>('s') }, agentId: brandString<AgentId>('claude-code'), title: '', cwd: '/work', updatedAt: minute(30),
    archived: false, unread: false, reachable: true, status: 'idle', recovery: 'ready', actions: [], segments,
  }
  const asked: string[] = []
  const directory = {
    index: {
      list: async () => [entry],
      async *follow(_query: unknown, signal: AbortSignal) {
        yield { kind: 'baseline', entries: [entry] }
        await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }) })
      },
    },
    usage: {
      calls(_ref: unknown, id: SegmentId, mark: string | undefined, signal: AbortSignal) {
        asked.push(id)
        const read = (key: string) => ({ keys: [key], places: {}, updatedAt: minute(30) })
        if (id === 's/1') return codexCallsOf(join(root, 'codex'), read(thread), mark, signal)
        return claudeCallsOf(join(root, 'projects'), read(id === 's/0' ? first : back), mark, signal)
      },
    },
  } as never as Pick<Directory, 'index' | 'usage'>
  /** Reads all of it, as a Host does that has the ledger but not how far it was read. */
  const count = async (ledger: Ledger) => {
    const readings = vi.spyOn(ledger, 'readings').mockReturnValue(new Map())
    asked.length = 0
    const report = vi.fn()
    const pace = { settleMs: 0, liveMs: 1, retryMs: 60_000 }
    const recorder = new Recorder({ directory, hostId, ledger, report, rateOf: () => undefined }, pace)
    const ending = new AbortController()
    const running = recorder.run(ending.signal)
    await vi.waitFor(() => { expect([asked.toSorted(), recorder.progress]).toEqual([['s/0', 's/1', 's/2'], undefined]) })
    await vi.waitFor(() => { expect(segments.map(({ id }) => ledger.reading(id)?.seen)).toEqual([minute(10), minute(20), minute(30)]) })
    ending.abort()
    await running
    readings.mockRestore()
    expect([report.mock.calls, recorder.gaps().size]).toEqual([[], 0])
    const found: Record<string, [calls: number, tokens: number]> = {}
    for (const slot of ledger.slots()) {
      const name = `${slot.session} ${ledger.houses.get(slot.house)!.house}`
      const [calls, tokens] = found[name] ?? [0, 0]
      found[name] = [calls + slot.calls, tokens + totalOf(slot)]
    }
    return found
  }
  return { write, count }
}

it('adds up to what the files say, whichever CLI and provider it was on, and to the same when all is read again', async () => {
  const { write, count } = setup()
  const old = claudeLine('a', 1, [2, 100, 1]) + claudeLine('a', 1, [2, 100, 8]) + claudeLine('b', 5, [5, 0, 7])
  write(`projects/-work/${first}.jsonl`, old)
  const told = codexCount(12, [100, 40, 10], [100, 40, 10])
  write(`codex/sessions/2026/12/23/rollout-2026-12-23T09-04-27-${thread}.jsonl`,
    codexLine(11, 'turn_context', { model: 'gpt-6.3-astra', turn_id: 't1' }) + told + told + codexCount(15, [250, 160, 25], [150, 120, 15]))
  // The one it went back to began with a copy of the lines of the first.
  write(`projects/-work/${back}.jsonl`, old + claudeLine('c', 22, [10, 0, 5]) + claudeLine('d', 27, [20, 0, 1]))
  const sums = {
    's claude-code/official': [3, 110 + 12 + 15], 's codex/official': [2, 110 + 165], 's claude-code/work': [1, 21],
  }
  const ledger = new Ledger(':memory:')
  expect(await count(ledger)).toEqual(sums)
  expect(await count(ledger)).toEqual(sums)
})
