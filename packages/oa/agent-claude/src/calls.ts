/**
 * The model calls of a Session, from the transcripts Claude Code keeps (looked at with 2.1.354). One call is written as
 * several lines, one for each part of the answer, every one with the same id and the usage of the whole call.
 */
import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CallBatch } from '@openatelier/agent-contracts/host'
import { type CallFormat, isMissing, pickedFields, readCalls, type SessionRecords } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsOf, textOf } from '@openatelier/agent-directory/parsing'

const wanted = {
  type: true, timestamp: true, isApiErrorMessage: true,
  message: {
    id: true, model: true,
    usage: { input_tokens: true, cache_read_input_tokens: true, cache_creation_input_tokens: true, output_tokens: true },
  },
} as const
/** The model of a line Claude Code wrote itself, without any call. */
const noModel = '<synthetic>'

function countIn(usage: Fields, name: string): number | undefined {
  const count = usage[name] ?? 0
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined
}

const format: CallFormat<null> = {
  initial: null,
  marks: ['"type":"assistant"', '"type": "assistant"'],
  read: (line) => {
    const fields = pickedFields(line, wanted)
    if (fields === undefined) return undefined
    // What was said may hold the same words.
    if (fields.type !== 'assistant') return {}
    const message = fieldsOf(fields.message)
    if (message.model === noModel || fields.isApiErrorMessage === true) return {}
    const usage = fieldsOf(message.usage)
    const key = textOf(message.id)
    const modelId = textOf(message.model)
    const at = Date.parse(String(fields.timestamp))
    const input = countIn(usage, 'input_tokens')
    const cacheRead = countIn(usage, 'cache_read_input_tokens')
    const cacheWrite = countIn(usage, 'cache_creation_input_tokens')
    const output = countIn(usage, 'output_tokens')
    const isCounted = usage.input_tokens !== undefined && usage.output_tokens !== undefined
    if (key === undefined || modelId === undefined || Number.isNaN(at) || !isCounted) return undefined
    if (input === undefined || cacheRead === undefined || cacheWrite === undefined || output === undefined) return undefined
    // Written of an answer that was cut off before its numbers came.
    if (input + cacheRead + cacheWrite + output === 0) return {}
    return { call: { key, at, modelId, input, cacheRead, cacheWrite, output } }
  },
}

async function entriesOf(directory: string, recursive = false): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true, recursive })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

async function isFile(path: string): Promise<boolean> {
  const stats = await lstat(path).catch((error: unknown) => {
    if (isMissing(error)) return undefined
    throw error
  })
  return stats?.isFile() === true
}

/** @param projects Where the transcripts are, one directory for each project.
 * @param key Claude Code's own id of a Session.
 * @returns Its transcript and those of its subagents. Only names are looked at.
 */
async function transcriptsOf(projects: string, key: string): Promise<string[]> {
  const folders = (await entriesOf(projects)).filter(folder => folder.isDirectory()).map(({ name }) => join(projects, name))
  const found = await Promise.all(folders.map(async (folder) => {
    const own = join(folder, `${key}.jsonl`)
    const subagents = await entriesOf(join(folder, key, 'subagents'), true)
    const theirs = subagents.filter(entry => entry.isFile() && entry.name.endsWith('.jsonl')).map(entry => join(entry.parentPath, entry.name))
    return [...await isFile(own) ? [own] : [], ...theirs]
  }))
  return found.flat()
}

/** Reads the calls of a Session.
 * @param projects Where the transcripts are.
 * @param session The Session.
 * @param mark Where the last reading ended.
 * @param signal Ends the reading.
 * @returns The calls, in batches.
 */
export async function* callsOf(
  projects: string, session: SessionRecords, mark: string | undefined, signal: AbortSignal,
): AsyncGenerator<CallBatch> {
  const files = await Promise.all(session.keys.map(key => transcriptsOf(projects, key)))
  yield* readCalls(files.flat(), mark, format, signal)
}
