/**
 * Stops the private daemon of a sandbox once its Host has stopped. The product leaves a daemon running when the Host
 * quits during a discovery or while the daemon is still starting; a sandbox nobody opens again would keep it for ever.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const stopMs = 20_000
const pollMs = 200

/** @param pid A process.
 * @returns It and everything it started, as process ids.
 */
function family(pid: number): number[] {
  const processes = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')
    .map(line => line.trim().split(/\s+/u).map(Number) as [pid: number, parent: number])
  const found = [pid]
  for (const parent of found) found.push(...processes.filter(row => row[1] === parent).map(row => row[0]))
  return found
}

/** @param pid A process.
 * @returns Whether it is still there.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // No such process.
    return false
  }
}

/** @param env The sandbox's environment; its data root holds the daemon's own lock file, so no other daemon is touched.
 * @returns Settles once the daemon and everything it started are gone, at once when there is none.
 */
export async function stopLeftDaemon(env: NodeJS.ProcessEnv): Promise<void> {
  assert.ok(env.OA_DATA_ROOT)
  const lock = join(env.OA_DATA_ROOT, 'paseo', 'paseo.pid')
  if (!existsSync(lock)) return
  const { pid } = JSON.parse(readFileSync(lock, 'utf8')) as { pid: number }
  if (!isRunning(pid)) return
  const processes = family(pid)
  try {
    process.kill(pid, 'SIGTERM')
  } catch (error) {
    // It can end by itself after it was looked at.
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
  const deadline = performance.now() + stopMs
  while (processes.some(isRunning) && performance.now() < deadline) await delay(pollMs)
  assert.deepEqual(processes.filter(isRunning), [], 'the daemon or a command it started is still running')
}
