/** Which Sessions a running Claude Code has open. Each process keeps a file about its own (2.1.353). */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { type Fields, readFields, textOf } from '@openatelier/agent-directory/parsing'

function isRunning(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
    return false
  }
  try {
    // Sends nothing. It fails when there is no such process.
    return process.kill(pid, 0)
  } catch (error) {
    // Someone else's process is a running one all the same.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/** @param directory Where Claude Code keeps the files, which need not exist.
 * @returns The ids of the Sessions that processes still running have open. A file that cannot be read tells nothing.
 */
export async function openSessions(directory: string): Promise<ReadonlySet<string>> {
  const names = (await readdir(directory).catch(() => [])).filter(name => name.endsWith('.json'))
  const nothing: Fields = {}
  const files = await Promise.all(names.map(name => readFields(join(directory, name)).catch(() => nothing)))
  const open = files.filter(file => isRunning(file?.pid)).map(file => textOf(file?.sessionId))
  return new Set(open.filter(id => id !== undefined))
}
