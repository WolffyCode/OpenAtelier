/**
 * Reads the model calls out of the log files an agent keeps of its Sessions, going on where the last reading ended. Only
 * numbers, times, ids and the names of models are taken (picked-fields.ts).
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'
import type { CallBatch, CallGap, ModelCall } from '@openatelier/agent-contracts/host'
import { fieldsIn, fieldsOf } from '@openatelier/agent-directory/parsing'

const chunkBytes = 1024 * 1024
/** Enough that keeping them is one short write. */
const batchCalls = 500
const newline = 0x0a
const lineStart = Buffer.from('{"')
const objectEnd = 0x7d
const carriageReturn = 0x0d

/** What one line tells. */
export interface LineFinding<State> {
  readonly call?: ModelCall
  /** What later lines are read with, when it changed. */
  readonly state?: State
  /** Another file whose calls belong to the same Session. */
  readonly file?: string
}

/** How an agent writes its log. */
export interface CallFormat<State> {
  /** What reading a file starts with. It is kept as JSON. */
  readonly initial: State
  /** A line without any of these tells nothing and is not looked into. */
  readonly marks: readonly string[]
  /** @returns What the line tells, or undefined when it should tell something and is not written in a known way. */
  read(line: Buffer, state: State): LineFinding<State> | undefined
}

interface Place<State> { readonly offset: number; readonly state: State }

/** @param error Why a file could not be opened or read.
 * @returns Whether this process may not read it.
 */
function isForbidden(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM')
}

/** Tells a file that is gone from one that cannot be read.
 * @param error Why a file could not be opened.
 * @returns Whether it is not there.
 */
export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/** @param error Why a file could not be read.
 * @returns Whether it is compressed and cannot be unpacked.
 */
function isBroken(error: unknown): boolean {
  return error instanceof Error && 'code' in error && /^(?:ZSTD_|Z_|ERR_ZSTD)/u.test(String(error.code))
}

/** @param line A line that is not looked into.
 * @returns Whether it looks like an object at all.
 */
function looksLikeObject(line: Buffer): boolean {
  const last = line.at(-1) === carriageReturn ? line.at(-2) : line.at(-1)
  return line.length === 0 || (line.subarray(0, lineStart.length).equals(lineStart) && last === objectEnd)
}

/** What a file compressed with zstd ends with, beside the name it had before. */
export const compressedSuffix = '.zst'

/** @param path A file.
 * @returns The name it had before it was compressed, by which it stays known.
 */
function plainPath(path: string): string {
  return path.endsWith(compressedSuffix) ? path.slice(0, -compressedSuffix.length) : path
}

/** @param path A file, plain or compressed.
 * @param offset Where to start, counted in what it holds.
 * @param signal Ends the reading.
 * @returns What it holds, part by part. A compressed one is unpacked from its start each time, and never held as a whole.
 */
async function* partsOf(path: string, offset: number, signal: AbortSignal): AsyncGenerator<Buffer> {
  if (!path.endsWith(compressedSuffix)) {
    yield* createReadStream(path, { start: offset, highWaterMark: chunkBytes, signal })
    return
  }
  let toPass = offset
  const unpacked = createZstdDecompress()
  // What fails, also in reading the file, is thrown to the loop below.
  pipeline(createReadStream(path, { signal }), unpacked, () => {})
  for await (const part of unpacked as AsyncIterable<Buffer>) {
    if (toPass < part.length) yield part.subarray(toPass)
    toPass = Math.max(0, toPass - part.length)
  }
}

/** The whole lines of a file from an offset on. A last line without its end is still being written, and left for later.
 * @param path The file.
 * @param offset Where a line starts.
 * @param signal Ends the reading.
 * @returns Lines, each with where the next one starts, in one list for each part read.
 */
async function* linesOf(path: string, offset: number, signal: AbortSignal): AsyncGenerator<{ line: Buffer; next: number }[]> {
  const isPlain = !path.endsWith(compressedSuffix)
  // One that got shorter was written anew. Calls that are read again keep their keys.
  let position = isPlain && offset > (await stat(path)).size ? 0 : offset
  let started: Buffer[] = []
  for await (const part of partsOf(path, position, signal)) {
    const lines: { line: Buffer; next: number }[] = []
    let from = 0
    for (let end = part.indexOf(newline); end >= 0; end = part.indexOf(newline, from)) {
      const rest = part.subarray(from, end)
      lines.push({ line: started.length === 0 ? rest : Buffer.concat([...started, rest]), next: position + end + 1 })
      started = []
      from = end + 1
    }
    if (from < part.length) started.push(part.subarray(from))
    position += part.length
    yield lines
  }
}

/** Reads the calls of one Session.
 * @param files Its files. One that is gone is left out, and so is a compressed one after the same file uncompressed.
 * @param mark Where the last reading ended, as its last batch says.
 * @param format How the files are written.
 * @param signal Ends the reading.
 * @param locate Finds a file that a line named.
 * @returns The calls in batches; the last one tells whether some are missing.
 */
export async function* readCalls<State>(
  files: readonly string[], mark: string | undefined, format: CallFormat<State>, signal: AbortSignal,
  locate: (name: string) => Promise<readonly string[]> = () => Promise.resolve([]),
): AsyncGenerator<CallBatch> {
  const kept = fieldsIn(mark ?? '{}')
  const places = new Map(Object.entries(fieldsOf(kept.places)) as [string, Place<State>][])
  const named = new Set(Object.keys(fieldsOf(kept.named)))
  const marks = format.marks.map(text => Buffer.from(text))
  const markNow = () => JSON.stringify({
    places: Object.fromEntries(places), named: Object.fromEntries([...named].map(name => [name, true])),
  })
  let gap: CallGap | undefined
  // The last line of a call has its final numbers.
  let calls = new Map<string, ModelCall>()
  const waiting = [...files, ...(await Promise.all([...named].map(locate))).flat()]
  if (waiting.length === 0) gap = 'missing'
  const seen = new Set<string>()
  for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
    const known = plainPath(path)
    if (seen.has(known)) continue
    seen.add(known)
    const place = places.get(known)
    let state = place?.state ?? format.initial
    /** Reading starts here again until the line can be read. */
    let stuck: Place<State> | undefined
    let offset = place?.offset ?? 0
    try {
      for await (const lines of linesOf(path, offset, signal)) {
        for (const { line, next } of lines) {
          const isTelling = marks.some(text => line.includes(text))
          const finding = isTelling ? format.read(line, state) : {}
          if (finding === undefined || (!isTelling && !looksLikeObject(line))) stuck ??= { offset, state }
          if (finding?.call) calls.set(finding.call.key, finding.call)
          if (finding?.state !== undefined) state = finding.state
          if (finding?.file !== undefined && !named.has(finding.file)) {
            named.add(finding.file)
            waiting.push(...await locate(finding.file))
          }
          offset = next
        }
        places.set(known, stuck ?? { offset, state })
        if (calls.size >= batchCalls) {
          yield { calls: [...calls.values()], mark: markNow() }
          calls = new Map()
        }
      }
    } catch (error) {
      if (isForbidden(error)) gap = 'forbidden'
      else if (isBroken(error)) gap ??= 'unreadable'
      else if (!isMissing(error)) throw error
    }
    if (stuck) gap ??= 'unreadable'
  }
  yield { calls: [...calls.values()], mark: markNow(), ...(gap === undefined ? {} : { gap }) }
}
