/** The Sessions in a configuration directory, for the list to take one over from. What was said in them is neither parsed nor passed on. */
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { type KeptSession, officialSupplier, pickedFields, type TerminalChoice } from '@openatelier/agent-directory-paseo'
import { fieldsIn, fieldsOf, textOf } from '@openatelier/agent-directory/parsing'

const sessionFile = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/u
/** The directory is named after the content of the first message, which may be a long text or an image. The title is written
 * again at the end of each turn (2.1.354).
 */
const headBytes = 64 * 1024
const tailBytes = 512 * 1024
/** Longer than a directory's name in a record, so one that is cut by the end of a part is whole in the next. */
const overlapBytes = 16 * 1024
/** The only records whose fields are read: a title in an object without another one inside, as no message is. */
const flat = /^\{(?:"\w+":(?:"(?:[^"\\]|\\.)*"|[\w.+-]+)(?:,|(?=\}$)))+\}$/u
const titled = /"type":"(?:ai|custom)-title"/u
const directory = /"cwd":("(?:[^"\\]|\\.)*")/u

interface Transcript { readonly key: string; readonly path: string; readonly updatedAt: number; readonly size: number }

/** @param projects Where the transcripts are, one directory for each project.
 * @param keys Only these Sessions, or all when absent.
 * @returns Every matching transcript, the latest first.
 */
async function transcriptsIn(projects: string, keys?: ReadonlySet<string>): Promise<Transcript[]> {
  const folders = await readdir(projects, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(folders.filter(folder => folder.isDirectory()).map(async (folder) => {
    const names = await readdir(join(projects, folder.name)).catch(() => [])
    return Promise.all(names.map(async (name): Promise<Transcript | undefined> => {
      const key = sessionFile.exec(name)?.[1]
      if (key === undefined || (keys && !keys.has(key))) return undefined
      const path = join(projects, folder.name, name)
      // One deleted meanwhile is none. A pipe would never end, and a link may lead to a file of anywhere else.
      const stats = await lstat(path).catch(() => undefined)
      return stats?.isFile() !== true ? undefined : { key, path, updatedAt: stats.mtimeMs, size: stats.size }
    }))
  }))
  return found.flat().filter(transcript => transcript !== undefined).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** @param tail The end of a transcript.
 * @returns The title the user gave the Session, or else the one Claude Code gave it.
 */
function titleIn(tail: string): string {
  const titles = tail.split('\n').filter(line => titled.test(line) && flat.test(line)).map(fieldsIn)
  const newest = (field: string) => titles.map(title => textOf(title[field])).findLast(title => title !== undefined)
  return newest('customTitle') ?? newest('aiTitle') ?? ''
}

/** @param transcript One transcript.
 * @returns What the list shows of it, or undefined when it names no directory to go on in.
 */
async function sessionOf({ key, path, updatedAt, size }: Transcript): Promise<KeptSession | undefined> {
  const file = await open(path)
  try {
    const read = async (length: number, position: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position)
      return buffer.toString('utf8', 0, bytesRead)
    }
    let named = directory.exec(await read(Math.min(headBytes, size), 0))?.[1]
    for (let position = headBytes - overlapBytes; named === undefined && position < size; position += tailBytes - overlapBytes) {
      named = directory.exec(await read(Math.min(tailBytes, size - position), position))?.[1]
    }
    if (named === undefined) return undefined
    const length = Math.min(tailBytes, size)
    return { key, cwd: String(JSON.parse(named)), title: titleIn(await read(length, size - length)), updatedAt }
  } finally {
    await file.close()
  }
}

/** @param projects Where the transcripts are.
 * @param query The directory they were made in, or any; and how many are wanted.
 * @returns The Sessions, the latest first. One that cannot be read is left out.
 */
export async function keptSessions(
  projects: string, { cwd, limit }: { readonly cwd?: string | undefined; readonly limit: number },
): Promise<KeptSession[]> {
  const found: KeptSession[] = []
  for (const transcript of await transcriptsIn(projects)) {
    if (found.length === limit) break
    const session = await sessionOf(transcript).catch(() => undefined)
    if (session && (cwd === undefined || session.cwd === cwd)) found.push(session)
  }
  return found
}

const replyFields = { type: true, isApiErrorMessage: true, isSidechain: true, message: { model: true } } as const

/** Read backwards so a long last prompt or many tool results do not hide the latest reply. */
async function lastModel({ path, size }: Transcript): Promise<string | undefined> {
  const file = await open(path)
  try {
    const rest: Buffer[] = []
    for (let end = size; end > 0;) {
      const length = Math.min(tailBytes, end)
      end -= length
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, end)
      if (bytesRead !== length) return undefined
      let until = length
      while (until > 0) {
        const start = buffer.lastIndexOf(10, until - 1) + 1
        const part = buffer.subarray(start, until)
        if (start === 0 && end > 0) {
          rest.push(part)
          break
        }
        const line = rest.length === 0 ? part : Buffer.concat([part, ...rest.reverse()])
        rest.length = 0
        until = start - 1
        if (!line.includes('"assistant"')) continue
        const record = pickedFields(line, replyFields)
        if (record?.type !== 'assistant' || record.isApiErrorMessage === true || record.isSidechain === true) continue
        const model = textOf(fieldsOf(record.message).model)
        if (model && model !== '<synthetic>') return model
      }
    }
    return undefined
  } finally {
    await file.close()
  }
}

/** Claude may omit the context window suffix in a recorded model id. */
function modelName(id: string): string {
  return id.trim().replace(/\[1m\]$/iu, '').toLowerCase()
}

function connectionFor(model: string | undefined, choices: ReadonlyMap<SupplierId, readonly string[]>): TerminalChoice {
  if (!model) return { supplierId: officialSupplier }
  const name = modelName(model)
  const matches = [...choices].flatMap(([supplierId, models]) => {
    const modelId = models.find(id => id === model) ?? models.find(id => modelName(id) === name)
    return modelId === undefined ? [] : [{ supplierId, modelId }]
  })
  const official = matches.find(match => match.supplierId === officialSupplier)
  if (official) return official
  if (matches.length === 1 && matches[0]) return matches[0]
  if (matches.length === 0 && name.startsWith('claude-')) return { supplierId: officialSupplier }
  const problem = matches.length === 0 ? `找不到提供模型「${model}」的提供方` : `多家提供方都有模型「${model}」，无法确定这段对话用的是哪一家`
  return { reason: `${problem}。请去设置的「模型与 CLI」里把用过的提供方加回来。` }
}

/** Identify the terminal connection from the last real reply. Older Claude models resume on the official default.
 * @param projects Claude Code's project directories.
 * @param keys Sessions offered by the daemon.
 * @param choices Models on each connection sharing these files.
 * @returns The connection and model to use or the reason for declining, by Session.
 */
export async function terminalConnections(
  projects: string, keys: ReadonlySet<string>, choices: ReadonlyMap<SupplierId, readonly string[]>,
): Promise<ReadonlyMap<string, TerminalChoice>> {
  const found = new Map<string, TerminalChoice>()
  for (const transcript of await transcriptsIn(projects, keys)) {
    const { key } = transcript
    if (found.has(key)) continue
    const model = await lastModel(transcript).catch(() => undefined)
    found.set(key, connectionFor(model, choices))
  }
  for (const key of keys) if (!found.has(key)) found.set(key, { supplierId: officialSupplier })
  return found
}
