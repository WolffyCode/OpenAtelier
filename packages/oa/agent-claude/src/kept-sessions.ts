/** The Sessions in a configuration directory, for the list to take one over from. What was said in them is not read. */
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { KeptSession } from '@openatelier/agent-directory-paseo'
import { fieldsOf, textOf } from '@openatelier/agent-directory/parsing'

const sessionFile = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/u
/** The directory is named in the first records, the title written again at the end of each turn (2.1.354). */
const headBytes = 64 * 1024
const tailBytes = 512 * 1024
/** The only records whose fields are read. Any other is told by its text alone and never parsed. */
const titled = /^\{[^{}]*"type":"(?:ai|custom)-title"[^{}]*\}$/u
const directory = /"cwd":("(?:[^"\\]|\\.)*")/u

interface Transcript { readonly key: string; readonly path: string; readonly updatedAt: number; readonly size: number }

/** @param projects Where the transcripts are, one directory for each project.
 * @returns Every transcript, the latest first.
 */
async function transcriptsIn(projects: string): Promise<Transcript[]> {
  const folders = await readdir(projects, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(folders.filter(folder => folder.isDirectory()).map(async (folder) => {
    const names = await readdir(join(projects, folder.name)).catch(() => [])
    return Promise.all(names.map(async (name): Promise<Transcript | undefined> => {
      const key = sessionFile.exec(name)?.[1]
      const path = join(projects, folder.name, name)
      // One deleted meanwhile is none.
      const stats = key === undefined ? undefined : await stat(path).catch(() => undefined)
      return key === undefined || stats === undefined ? undefined : { key, path, updatedAt: stats.mtimeMs, size: stats.size }
    }))
  }))
  return found.flat().filter(transcript => transcript !== undefined).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** @param tail The end of a transcript.
 * @returns The title the user gave the Session, or else the one Claude Code gave it.
 */
function titleIn(tail: string): string {
  const titles = tail.split('\n').filter(line => titled.test(line)).map(line => fieldsOf(JSON.parse(line)))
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
    const named = directory.exec(await read(Math.min(headBytes, size), 0))?.[1]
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
