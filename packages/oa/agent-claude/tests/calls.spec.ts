/** Lines as Claude Code 2.1.354 writes them, with made-up numbers. */
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CallBatch, ModelCall } from '@openatelier/agent-contracts/host'
import { expect, it, onTestFinished } from 'vitest'
import { callsOf } from '../src/calls.ts'

const key = '11111111-1111-4111-8111-111111111111'
const { signal } = new AbortController()

function line(id: string, tokens: readonly [number, number, number, number], more: object = {}): string {
  const [input, read, write, output] = tokens
  return JSON.stringify({
    parentUuid: null, isSidechain: false, type: 'assistant', timestamp: '2026-12-24T14:47:37.663Z', requestId: `req_${id}`,
    message: {
      id, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: '"type":"assistant" {"usage":{"input_tokens":99}}' }],
      usage: {
        input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output,
        cache_creation: { ephemeral_1h_input_tokens: write, ephemeral_5m_input_tokens: 0 }, service_tier: 'standard',
      },
    },
    ...more,
  }) + '\n'
}

function setup() {
  const projects = mkdtempSync(join(tmpdir(), 'oa-claude-calls-'))
  onTestFinished(() => { rmSync(projects, { recursive: true }) })
  mkdirSync(join(projects, '-work'))
  const file = join(projects, '-work', `${key}.jsonl`)
  const read = async (mark?: string, keys = [key]) => {
    const batches: CallBatch[] = []
    for await (const batch of callsOf(projects, { keys, places: {}, updatedAt: 0 }, mark, signal)) batches.push(batch)
    const calls = new Map<string, ModelCall>()
    batches.forEach((batch) => { batch.calls.forEach((call) => { calls.set(call.key, call) }) })
    return { calls: [...calls.values()], mark: batches.at(-1)!.mark, gap: batches.at(-1)!.gap }
  }
  return { projects, file, read }
}

it('counts a call once, however many lines it has', async () => {
  const { file, read } = setup()
  const said = JSON.stringify({ type: 'user', message: { role: 'user', content: 'tell me' } }) + '\n'
  writeFileSync(file, said + line('a', [2, 100, 30, 1]) + line('a', [2, 100, 30, 9]) + line('b', [5, 0, 0, 7]))
  const { calls, gap } = await read()
  expect(calls).toEqual([
    { key: 'a', at: Date.parse('2026-12-24T14:47:37.663Z'), modelId: 'claude-opus-5-6', input: 2, cacheRead: 100, cacheWrite: 30, output: 9 },
    { key: 'b', at: Date.parse('2026-12-24T14:47:37.663Z'), modelId: 'claude-opus-5-6', input: 5, cacheRead: 0, cacheWrite: 0, output: 7 },
  ])
  expect(gap).toBeUndefined()
})

it('goes on where it ended, and leaves a line that is still being written', async () => {
  const { file, read } = setup()
  const second = line('b', [1, 1, 1, 1])
  writeFileSync(file, line('a', [1, 1, 1, 1]) + second.slice(0, 80))
  const first = await read()
  expect(first.calls.map(call => call.key)).toEqual(['a'])
  expect(first.gap).toBeUndefined()
  appendFileSync(file, second.slice(80))
  const next = await read(first.mark)
  expect(next.calls.map(call => call.key)).toEqual(['b'])
  expect((await read(next.mark)).calls).toEqual([])
})

it('reads the subagents of the conversation and what it went back from', async () => {
  const { projects, file, read } = setup()
  const left = '22222222-2222-4222-8222-222222222222'
  mkdirSync(join(projects, '-work', key, 'subagents'), { recursive: true })
  writeFileSync(file, line('a', [1, 1, 1, 1]))
  writeFileSync(join(projects, '-work', key, 'subagents', 'agent-1.jsonl'), line('c', [3, 0, 0, 3], { isSidechain: true }))
  // Going back goes on in a copy, which has the lines before as well.
  writeFileSync(join(projects, '-work', `${left}.jsonl`), line('a', [1, 1, 1, 1]) + line('d', [4, 0, 0, 4]))
  expect((await read(undefined, [key, left])).calls.map(call => call.key).toSorted()).toEqual(['a', 'c', 'd'])
  expect(await read(undefined, ['33333333-3333-4333-8333-333333333333'])).toMatchObject({ calls: [], gap: 'missing' })
})

it('does not count what Claude Code wrote itself, or an answer cut off before its numbers', async () => {
  const { file, read } = setup()
  const none = JSON.stringify({ type: 'assistant', timestamp: '2026-12-24T14:47:37.663Z', message: { id: 'x', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } } })
  writeFileSync(file, none + '\n' + line('cut', [0, 0, 0, 0]))
  expect(await read()).toMatchObject({ calls: [], gap: undefined })
})

it('says that something is missing while a line cannot be read, and catches up once it can', async () => {
  const { file, read } = setup()
  const strange = JSON.stringify({ type: 'assistant', timestamp: '2026-12-24T14:47:37.663Z', message: { id: 'b', model: 'm', usage: { tokens: 5 } } }) + '\n'
  writeFileSync(file, line('a', [1, 1, 1, 1]) + strange + line('c', [1, 1, 1, 1]))
  const first = await read()
  expect(first).toMatchObject({ gap: 'unreadable' })
  expect(first.calls.map(call => call.key)).toEqual(['a', 'c'])
  writeFileSync(file, line('a', [1, 1, 1, 1]) + line('b', [2, 2, 2, 2]) + line('c', [1, 1, 1, 1]))
  const next = await read(first.mark)
  expect(next.gap).toBeUndefined()
  expect(next.calls.map(call => call.key)).toEqual(['b', 'c'])
  writeFileSync(file, 'no longer lines of objects\n')
  expect(await read()).toMatchObject({ calls: [], gap: 'unreadable' })
})

it('says that it may not read a file', async () => {
  const { file, read } = setup()
  writeFileSync(file, line('a', [1, 1, 1, 1]))
  chmodSync(file, 0)
  const refused = await read()
  expect(refused).toMatchObject({ calls: [], gap: 'forbidden' })
  chmodSync(file, 0o600)
  expect((await read(refused.mark)).calls).toHaveLength(1)
})

it('reads lines longer than one part of the file', async () => {
  const { file, read } = setup()
  const long = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2_500_000) } }) + '\n'
  writeFileSync(file, line('a', [1, 1, 1, 1]) + long + line('b', [1, 1, 1, 1]))
  expect((await read()).calls.map(call => call.key)).toEqual(['a', 'b'])
})
