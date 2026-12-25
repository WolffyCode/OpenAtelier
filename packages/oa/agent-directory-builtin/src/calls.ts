/**
 * The model calls of a DSH Session and of the subagents and side conversations it started, from their event logs. One
 * attempt settles as `assistant/message` or `assistant/attempt`; a later settlement of the same step takes its place unless
 * a retry started in between, as in the token meter (packages/llm/token-meter/src/usage-projection.ts).
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-compaction'
import { lastAssistantStreamChunk, type TokenUsage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-retry/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallBatch, CallTokens, ModelCall, NativeRef } from '@openatelier/agent-contracts/host'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { z } from 'zod'

const eventsAtOnce = 500

/** Where the reading of one log ended, and what later events are read with. */
const placeSchema = z.object({
  offset: z.number(),
  /** The route of the requests, from the newest header. */
  route: z.object({ provider: z.string(), model: z.string() }).optional(),
  /** The step the retries are of. */
  step: z.object({ turn: z.number(), step: z.number(), retries: z.number() }).optional(),
})
const markSchema = z.record(z.string(), placeSchema)
type Place = z.output<typeof placeSchema>

function tokensOf(usage: TokenUsage): CallTokens {
  const { inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 } = usage
  return { input: inputTokens, cacheRead: cacheReadTokens, cacheWrite: cacheWriteTokens, output: outputTokens }
}

function retriesOf(place: Place, { turn, step }: { readonly turn: number; readonly step: number }): number {
  return place.step?.turn === turn && place.step.step === step ? place.step.retries : 0
}

function callOf(id: SessionId, place: Place, event: SessionEvent): ModelCall | undefined {
  if (event.type === 'compaction/summary') {
    const { usage, provider, model } = event.data
    return usage && { key: `${id}:compaction:${String(event.seq)}`, at: event.time, supplierId: brandString<SupplierId>(provider), modelId: model, ...tokensOf(usage) }
  }
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return undefined
  const { data } = event
  const usage = ('usage' in data ? data.usage : undefined) ?? lastAssistantStreamChunk(data.stream, 'usage')?.usage
  if (usage === undefined || place.route === undefined) return undefined
  const key = [id, data.turn, data.step, retriesOf(place, data)].join(':')
  return { key, at: event.time, supplierId: brandString<SupplierId>(place.route.provider), modelId: place.route.model, ...tokensOf(usage) }
}

function placeAfter(place: Place, event: SessionEvent): Place {
  const after = { ...place, offset: event.seq + 1 }
  if (event.type === 'request/header') {
    const { provider, model } = event.data.header.config
    return { ...after, route: { provider, model } }
  }
  if (event.type !== 'llm/retry-started') return after
  const { turn, step } = event.data
  return { ...after, step: { turn, step, retries: retriesOf(place, event.data) + 1 } }
}

/** @param rows Every Session.
 * @param root One of them.
 * @returns It with the subagents and side conversations it started, and theirs. One that took its place after a message was
 * taken back is a conversation of its own.
 */
function startedBy(rows: readonly SessionSummary[], root: SessionId): SessionId[] {
  const started = [root]
  for (const id of started) {
    const children = rows.filter(({ parentSessionId, origin }) => parentSessionId === id && (origin === 'subagent' || origin === 'side'))
    started.push(...children.map(({ sessionId }) => sessionId))
  }
  return started
}

/** Reads the calls of a Session.
 * @param ctx Host services.
 * @param native The Session.
 * @param mark Where the last reading ended.
 * @param signal Ends the reading.
 * @returns The calls, in batches.
 */
export async function* builtinCalls(
  ctx: Context, native: NativeRef, mark: string | undefined, signal: AbortSignal,
): AsyncGenerator<CallBatch> {
  const places = new Map(Object.entries(mark === undefined ? {} : markSchema.parse(JSON.parse(mark))))
  const markNow = () => JSON.stringify(Object.fromEntries(places))
  const { items } = await ctx.sessionController.list({}, signal)
  for (const id of startedBy(items, brandString<SessionId>(native.id))) {
    await using log = await ctx.sessionPersistence.open(id, 'read', { signal })
    // What a fork took over was called in the Session it is from.
    let place = places.get(id) ?? { offset: log.inheritedEventCount }
    for (;;) {
      const { events } = await log.read(place.offset, eventsAtOnce, { signal })
      const calls = new Map<string, ModelCall>()
      for (const event of events) {
        const call = callOf(id, place, event)
        if (call) calls.set(call.key, call)
        place = placeAfter(place, event)
      }
      places.set(id, place)
      if (calls.size > 0) yield { calls: [...calls.values()], mark: markNow() }
      if (events.length < eventsAtOnce) break
    }
  }
  yield { calls: [], mark: markNow() }
}
