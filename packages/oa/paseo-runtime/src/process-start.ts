/** When a process started, which tells the writer of a record from a later process with the same PID. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** What `ps` exits with when no such process runs. */
const noProcess = 1

/** @param pid Running process.
 * @returns Its start in milliseconds since the epoch, cut to the second. Undefined when it is gone, and on Windows.
 */
export async function processStartedAt(pid: number): Promise<number | undefined> {
  if (process.platform === 'win32') {
    return undefined
  }
  try {
    const { stdout } = await run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' } })
    return Date.parse(`${stdout.trim()} UTC`)
  } catch (error) {
    if ((error as { code?: unknown }).code === noProcess) {
      return undefined
    }
    throw error
  }
}
