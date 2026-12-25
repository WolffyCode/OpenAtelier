/** Checked against the token meter's own projection, which goes by the same rules but keeps only a total. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { tokenUsageProjectionDefinition } from '../../../llm/token-meter/src/usage-projection.ts'
import type { InstanceId, ModelCall, NativeId } from '@openatelier/agent-contracts/host'
import { expect, it, onTestFinished } from 'vitest'
import { builtinCalls } from '../src/calls.ts'
import { builtinKey } from '../src/identity.ts'

type Loose = { type: string; data: object }
const { signal } = new AbortController()
const usage = (input: number, output = 1) => ({ inputTokens: input, outputTokens: output, cacheReadTokens: 10, cacheWriteTokens: 0 })
const header = (provider: string, model: string): Loose => ({ type: 'request/header', data: { header: { config: { provider, model } }, reason: 'initial' } })
const message = (turn: number, step: number, used?: object): Loose => ({ type: 'assistant/message', data: { turn, step, stream: [], ...used ? { usage: used } : {} } })
const attempt = (turn: number, step: number, used: object): Loose => ({
  type: 'assistant/attempt', data: { turn, step, stream: [{ type: 'chunk', time: 1, chunk: { type: 'usage', usage: used } }] },
})
const retry = (turn: number, step: number): Loose => ({ type: 'llm/retry-started', data: { turn, step } })

interface Log { events: Loose[]; inherited?: number; parent?: string; origin?: string }

function setup(logs: Record<string, Log>) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const eventsOf = (id: string): SessionEvent[] => logs[id]!.events.map((event, seq) => ({ ...event, seq, time: 1000 + seq }) as never)
  ctx.provide('sessionController', {
    list: () => Promise.resolve({ items: Object.entries(logs).map(([sessionId, { parent, origin }]) => ({
      sessionId, ...parent === undefined ? {} : { parentSessionId: parent }, ...origin === undefined ? {} : { origin },
    })) }),
  })
  ctx.provide('sessionPersistence', {
    open: (id: SessionId) => Promise.resolve({
      inheritedEventCount: logs[id]!.inherited ?? 0,
      read: (from: number, length: number) => Promise.resolve({ events: eventsOf(id).slice(from, from + length) }),
      [Symbol.asyncDispose]: () => Promise.resolve(),
    }),
  })
  const read = async (id: string, mark?: string) => {
    const calls = new Map<string, ModelCall>()
    let last = ''
    const native = { provider: builtinKey, instance: brandString<InstanceId>('i'), id: brandString<NativeId>(id) }
    for await (const batch of builtinCalls(ctx, native, mark, signal)) {
      batch.calls.forEach((call) => { calls.set(call.key, call) })
      last = batch.mark
    }
    return { calls: [...calls.values()], mark: last }
  }
  return { read, eventsOf }
}

it('tells each call with its own route, and counts retries as the token meter does', async () => {
  const events = [
    header('deepseek-official', 'deepseek-flash'), message(1, 1, usage(5)), attempt(1, 2, usage(7)), message(1, 2, usage(8)),
    attempt(2, 1, usage(9)), retry(2, 1), attempt(2, 1, usage(11)), retry(2, 1), message(2, 1, usage(12)), message(2, 2),
    header('relay', 'other'), message(3, 1, usage(13, 4)),
  ]
  const { read, eventsOf } = setup({ s: { events } })
  const { calls } = await read('s')
  expect(calls.map(({ supplierId, modelId, input, at }) => [supplierId, modelId, input, at])).toEqual([
    ['deepseek-official', 'deepseek-flash', 5, 1001], ['deepseek-official', 'deepseek-flash', 8, 1003], ['deepseek-official', 'deepseek-flash', 9, 1004],
    ['deepseek-official', 'deepseek-flash', 11, 1006], ['deepseek-official', 'deepseek-flash', 12, 1008], ['relay', 'other', 13, 1011],
  ])
  type State = ReturnType<typeof tokenUsageProjectionDefinition.init>
  const { totals } = eventsOf('s').reduce<State>((state, event) => tokenUsageProjectionDefinition.apply(state, event) as State, tokenUsageProjectionDefinition.init())
  const sum = (name: 'input' | 'cacheRead' | 'cacheWrite' | 'output') => calls.reduce((total, call) => total + call[name], 0)
  expect({ uncachedInputTokens: sum('input'), cacheReadTokens: sum('cacheRead'), cacheWriteTokens: sum('cacheWrite'), outputTokens: sum('output') }).toEqual(totals)
})

it('goes on from the mark in the middle of a step', async () => {
  const events = [header('p', 'm'), attempt(1, 1, usage(1)), retry(1, 1)]
  const { read } = setup({ s: { events } })
  const first = await read('s')
  events.push(message(1, 1, usage(2)))
  const next = await read('s', first.mark)
  expect(next.calls).toMatchObject([{ supplierId: 'p', modelId: 'm', input: 2 }])
  expect(next.calls[0]?.key).not.toBe(first.calls[0]?.key)
  expect((await read('s', next.mark)).calls).toEqual([])
})

it('counts the summary of a compaction, and what subagents and side conversations used', async () => {
  const summary: Loose = { type: 'compaction/summary', data: { provider: 'p', model: 'small', usage: usage(3) } }
  const used = (input: number): Loose[] => [header('p', 'm'), message(1, 1, usage(input))]
  const { read } = setup({
    s: { events: [...used(1), summary] },
    sub: { events: used(20), parent: 's', origin: 'subagent' }, below: { events: used(30), parent: 'sub', origin: 'subagent' },
    // A side conversation starts with a copy of the one it is from.
    side: { events: [...used(1), summary, ...used(40)], inherited: 3, parent: 's', origin: 'side' },
    // This one took the place of the conversation and counts for itself.
    back: { events: [...used(1), ...used(50)], inherited: 2, parent: 's', origin: 'rewind' },
  })
  expect((await read('s')).calls.map(({ modelId, input }) => [modelId, input])).toEqual([['m', 1], ['small', 3], ['m', 20], ['m', 40], ['m', 30]])
  expect((await read('back')).calls.map(({ input }) => input)).toEqual([50])
})

it('reads a log longer than one part of it', async () => {
  const events = [header('p', 'm'), ...Array.from({ length: 1200 }, (_, index) => message(index, 1, usage(1)))]
  const { read } = setup({ s: { events } })
  expect((await read('s')).calls).toHaveLength(1200)
})
