/**
 * The model calls of a Session, from the rollout files Codex keeps (0.177.4; codex-rs c320b5c69e). A `token_count` line
 * has the running total of the thread, and comes again with the same total when nothing was called. A fork may start with
 * a copy of the lines before it, so a call is known by its turn and the total after it.
 */
import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CallBatch, CallTokens } from '@openatelier/agent-contracts/host'
import {
  type CallFormat, compressedSuffix, isMissing, type LineFinding, pickedFields, readCalls, type SessionRecords,
} from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsOf, textOf } from '@openatelier/agent-directory/parsing'

const counts = { input_tokens: true, cached_input_tokens: true, cache_write_input_tokens: true, output_tokens: true } as const
const wanted = {
  type: true, timestamp: true,
  payload: {
    type: true, turn_id: true, model: true, agent_thread_id: true, item: { agent_thread_id: true },
    info: { total_token_usage: counts, last_token_usage: counts },
  },
} as const
const dayMs = 24 * 60 * 60 * 1000

/** What a line is read with. */
interface Reading {
  readonly modelId?: string
  readonly turnId?: string
  /** The running total so far. */
  readonly total?: CallTokens
}

/** Codex counts what a cache had as input as well. */
function tokensIn(value: unknown): CallTokens | undefined {
  const usage = fieldsOf(value)
  const all = [usage.input_tokens, usage.cached_input_tokens, usage.cache_write_input_tokens ?? 0, usage.output_tokens]
  if (!all.every(count => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)) return undefined
  const [whole, cacheRead, cacheWrite, output] = all as [number, number, number, number]
  const input = whole - cacheRead - cacheWrite
  return input < 0 ? undefined : { input, cacheRead, cacheWrite, output }
}

const none: CallTokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }

function less(total: CallTokens, before: CallTokens): CallTokens {
  return {
    input: total.input - before.input, cacheRead: total.cacheRead - before.cacheRead,
    cacheWrite: total.cacheWrite - before.cacheWrite, output: total.output - before.output,
  }
}

/** @param total The running total now.
 * @param before The one of the line before, or undefined for the first in a file.
 * @param last What Codex says the last call used.
 * @returns What was used in between.
 */
function usedSince(total: CallTokens, before: CallTokens | undefined, last: CallTokens): CallTokens {
  // A fork that refers to its parent's file goes on from a total that is not in its own.
  if (before === undefined) return last
  const used = less(total, before)
  // Codex starts the total anew when a request did not fit the model.
  return Object.values(used).some(count => count < 0) ? less(total, none) : used
}

function countedCall(fields: Fields, payload: Fields, reading: Reading): LineFinding<Reading> | undefined {
  // Only the allowances of the account changed.
  if (payload.info === undefined) return {}
  const info = fieldsOf(payload.info)
  const total = tokensIn(info.total_token_usage)
  const last = tokensIn(info.last_token_usage)
  const at = Date.parse(String(fields.timestamp))
  const { modelId, turnId } = reading
  if (total === undefined || last === undefined || Number.isNaN(at)) return undefined
  const state = { ...reading, total }
  const used = usedSince(total, reading.total, last)
  if (Object.values(used).every(count => count === 0)) return { state }
  if (modelId === undefined || turnId === undefined) return undefined
  const key = [turnId, total.input, total.cacheRead, total.cacheWrite, total.output].join(':')
  return { state, call: { key, at, modelId, ...used } }
}

const format: CallFormat<Reading> = {
  initial: {},
  marks: ['"token_count"', '"turn_context"', '"agent_thread_id"'],
  read: (line, reading) => {
    const fields = pickedFields(line, wanted)
    if (fields === undefined) return undefined
    const payload = fieldsOf(fields.payload)
    if (fields.type === 'turn_context') {
      const modelId = textOf(payload.model)
      const turnId = textOf(payload.turn_id)
      return modelId === undefined || turnId === undefined ? undefined : { state: { ...reading, modelId, turnId } }
    }
    // What was said may hold the same words.
    if (fields.type !== 'event_msg') return {}
    if (payload.type === 'token_count') return countedCall(fields, payload, reading)
    const file = textOf(payload.agent_thread_id) ?? textOf(fieldsOf(payload.item).agent_thread_id)
    return file === undefined ? {} : { file }
  },
}

async function entriesOf(directory: string): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

/** @param key A thread's id, a UUID that starts with the time it was made (version 7).
 * @returns That time, or undefined for another kind of id.
 */
function madeAt(key: string): number | undefined {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7/u.test(key) ? Number.parseInt(key.slice(0, 8) + key.slice(9, 13), 16) : undefined
}

/** @param from The first day.
 * @param until The last one.
 * @returns The folders of the days, one more at either end: Codex names them by its own time zone.
 */
function dayFolders(from: number, until: number): string[] {
  const days: string[] = []
  for (let day = from - dayMs; day <= until + 2 * dayMs; day += dayMs) {
    days.push(join(...new Date(day).toISOString().slice(0, 10).split('-') as [string, string, string]))
  }
  return days
}

/** @param home Codex's home.
 * @param key A thread's id.
 * @param until When it was used last.
 * @returns Its files, those Codex has compressed last. Going back may add another one on a later day. Only names are looked at.
 */
async function rolloutsOf(home: string, key: string, until: number): Promise<string[]> {
  const made = madeAt(key)
  const days = made === undefined ? [] : dayFolders(made, until).map(day => join(home, 'sessions', day))
  const found = await Promise.all([...days, join(home, 'archived_sessions')].map(async (folder) => {
    const files = (await entriesOf(folder)).filter(entry => entry.isFile() && /\.jsonl(?:\.zst)?$/u.test(entry.name))
    return files.filter(({ name }) => name.includes(`-${key}.`) || name.includes(`-${key}_`)).map(({ name }) => join(folder, name))
  }))
  const isCompressed = (path: string) => path.endsWith(compressedSuffix)
  return found.flat().toSorted((left, right) => Number(isCompressed(left)) - Number(isCompressed(right)))
}

/** Reads the calls of a Session.
 * @param home Codex's home for the connection the Session is on.
 * @param session The Session.
 * @param mark Where the last reading ended.
 * @param signal Ends the reading.
 * @returns The calls, in batches.
 */
export async function* callsOf(
  home: string, session: SessionRecords, mark: string | undefined, signal: AbortSignal,
): AsyncGenerator<CallBatch> {
  const locate = (key: string) => rolloutsOf(home, key, session.updatedAt)
  const files = await Promise.all(session.keys.map(locate))
  yield* readCalls(files.flat(), mark, format, signal, locate)
}
