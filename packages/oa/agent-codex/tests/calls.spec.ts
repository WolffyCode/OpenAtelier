/** Lines as Codex 0.177.4 writes them, with made-up numbers. */
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import type { CallBatch, ModelCall } from '@openatelier/agent-contracts/host'
import { expect, it, onTestFinished } from 'vitest'
import { callsOf } from '../src/calls.ts'

/** Made on 2026-12-23. */
const key = '01a2a225-0d2a-7e90-a46c-c5fd4129a2d2'
const forked = '01a2a374-ce00-7d83-8135-3940cff99aaa'
const child = '01a2a226-0d2a-7e90-a46c-c5fd4129a2d2'
const { signal } = new AbortController()
type Usage = readonly [input: number, cached: number, output: number]

const record = (type: string, payload: object) => JSON.stringify({ timestamp: '2026-12-23T09:04:38.526Z', type, payload }) + '\n'
const turn = (id: string, model = 'gpt-6.3-astra') => (
  record('event_msg', { type: 'task_started', turn_id: id }) + record('turn_context', { model, turn_id: id, cwd: '/work' })
)
const usage = ([input, cached, output]: Usage) => ({
  input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output,
  reasoning_output_tokens: 0, total_tokens: input + output,
})
const count = (total: Usage, last: Usage) => record('event_msg', {
  type: 'token_count', info: { total_token_usage: usage(total), last_token_usage: usage(last), model_context_window: 950000 }, rate_limits: null,
})

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'oa-codex-calls-'))
  onTestFinished(() => { rmSync(home, { recursive: true }) })
  const fileOf = (id: string, day = '23') => join(home, 'sessions', '2026', '12', day, `rollout-2026-12-${day}T09-04-27-${id}.jsonl`)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const read = async (mark?: string, keys = [key]) => {
    const updatedAt = Date.parse('2026-12-24T00:00:00Z')
    const calls = new Map<string, ModelCall>()
    let last: CallBatch | undefined
    for await (last of callsOf(home, { keys, places: {}, updatedAt }, mark, signal)) {
      last.calls.forEach((call) => { calls.set(call.key, call) })
    }
    const all = [...calls.values()]
    const used = all.map(({ modelId, input, cacheRead, output }) => [modelId, input, cacheRead, output])
    return { mark: last!.mark, gap: last!.gap, used }
  }
  return { home, fileOf, write, read }
}

it('counts every call of a turn, without what is told again', async () => {
  const { fileOf, write, read } = setup()
  const again = count([100, 40, 10], [100, 40, 10])
  const lines = turn('t1') + again + again + count([250, 160, 25], [150, 120, 15])
    + record('event_msg', { type: 'token_count', info: null, rate_limits: {} })
  write(fileOf(key), lines)
  const first = await read()
  expect(first).toMatchObject({ gap: undefined, used: [['gpt-6.3-astra', 60, 40, 10], ['gpt-6.3-astra', 30, 120, 15]] })
  write(fileOf(key), lines + turn('t2', 'gpt-6.1-sol') + count([260, 160, 30], [10, 0, 5]))
  expect((await read(first.mark)).used).toEqual([['gpt-6.1-sol', 10, 0, 5]])
})

it('keeps to the total where Codex estimates the last call, and starts anew when Codex does', async () => {
  const { fileOf, write, read } = setup()
  write(fileOf(key), turn('t1') + count([100, 0, 10], [100, 0, 10])
    // After a compaction only an estimate of what is left is told, with the total unchanged.
    + count([100, 0, 10], [0, 0, 0]) + count([0, 0, 0], [0, 0, 0]) + count([30, 10, 3], [30, 10, 3]))
  expect(await read()).toMatchObject({ gap: undefined, used: [['gpt-6.3-astra', 100, 0, 10], ['gpt-6.3-astra', 20, 10, 3]] })
})

it('counts what a fork copied from the thread before only once', async () => {
  const { fileOf, write, read } = setup()
  const before = turn('t1') + count([100, 0, 10], [100, 0, 10])
  write(fileOf(key), before + turn('t2') + count([150, 0, 15], [50, 0, 5]))
  write(fileOf(forked, '24'), record('session_meta', { id: forked, forked_from_id: key }) + before + turn('t3') + count([170, 0, 17], [70, 0, 7]))
  expect((await read(undefined, [forked, key])).used.map(([, input]) => input).toSorted()).toEqual([100, 50, 70].toSorted())
})

it('goes on from the total of a thread whose lines are not in the fork', async () => {
  const { fileOf, write, read } = setup()
  write(fileOf(forked), turn('t3') + count([1070, 0, 107], [70, 0, 7]) + count([1090, 0, 109], [20, 0, 2]))
  expect((await read(undefined, [forked])).used).toEqual([['gpt-6.3-astra', 70, 0, 7], ['gpt-6.3-astra', 20, 0, 2]])
})

it('finds the threads of subagents, also on the next reading, and one that was put away or went back', async () => {
  const { home, fileOf, write, read } = setup()
  const started = record('event_msg', { type: 'sub_agent_activity', agent_thread_id: child, agent_path: '/a', kind: 'started' })
  write(fileOf(key), turn('t1') + count([100, 0, 10], [100, 0, 10]) + started)
  write(fileOf(child), turn('c1', 'gpt-6.1-sol') + count([7, 0, 1], [7, 0, 1]))
  const first = await read()
  expect(first.used).toEqual([['gpt-6.3-astra', 100, 0, 10], ['gpt-6.1-sol', 7, 0, 1]])
  write(fileOf(child), turn('c1', 'gpt-6.1-sol') + count([7, 0, 1], [7, 0, 1]) + count([9, 0, 2], [2, 0, 1]))
  write(fileOf(`${key}_${forked}`, '24'), turn('t4') + count([105, 0, 11], [5, 0, 1]))
  expect((await read(first.mark)).used).toEqual([['gpt-6.3-astra', 5, 0, 1], ['gpt-6.1-sol', 2, 0, 1]])
  mkdirSync(join(home, 'archived_sessions'))
  renameSync(fileOf(key), join(home, 'archived_sessions', `rollout-2026-12-23T09-04-27-${key}.jsonl`))
  expect((await read()).used).toHaveLength(4)
})

it('reads a file Codex compressed, goes on with it, and says when it cannot be unpacked', async () => {
  const { fileOf, write, read } = setup()
  const first = turn('t1') + count([100, 40, 10], [100, 40, 10])
  const second = turn('t2') + count([150, 60, 15], [50, 20, 5])
  const filler = record('response_item', { type: 'message', content: 'x'.repeat(300_000) })
  write(fileOf(key), first)
  const before = await read()
  rmSync(fileOf(key))
  // Codex may write several frames, one after another.
  const packed = Buffer.concat([zstdCompressSync(first + filler), zstdCompressSync(second)])
  writeFileSync(`${fileOf(key)}.zst`, packed)
  expect(await read(before.mark)).toMatchObject({ gap: undefined, used: [['gpt-6.3-astra', 30, 20, 5]] })
  expect((await read()).used).toHaveLength(2)
  // One that is written on is there uncompressed as well.
  write(fileOf(key), first + filler + second + turn('t3') + count([160, 60, 15], [10, 0, 0]))
  expect((await read()).used).toHaveLength(3)
  rmSync(fileOf(key))
  writeFileSync(`${fileOf(key)}.zst`, packed.subarray(0, packed.length - 20))
  expect(await read()).toMatchObject({ gap: 'unreadable' })
  writeFileSync(`${fileOf(key)}.zst`, 'nothing of the kind')
  const broken = await read()
  expect(broken).toMatchObject({ gap: 'unreadable', used: [] })
  writeFileSync(`${fileOf(key)}.zst`, packed)
  expect((await read(broken.mark)).used).toHaveLength(2)
})

it.each([
  ['other names', turn('t1') + record('event_msg', { type: 'token_count', info: { total: 5 } })],
  ['no model', count([5, 0, 1], [5, 0, 1])],
  ['no objects', 'garbage\n'],
])('says that something is missing with %s', async (_what, text) => {
  const { fileOf, write, read } = setup()
  write(fileOf(key), text)
  const first = await read()
  expect(first).toMatchObject({ gap: 'unreadable', used: [] })
  write(fileOf(key), turn('t1') + count([100, 40, 10], [100, 40, 10]))
  expect(await read(undefined)).toMatchObject({ gap: undefined, used: [['gpt-6.3-astra', 60, 40, 10]] })
})
