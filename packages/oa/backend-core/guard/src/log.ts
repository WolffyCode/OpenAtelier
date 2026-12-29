import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const largestBytes = 4 * 1024 * 1024

/**
 * Add a line to `logs/<name>.log` below the data root. A full file becomes `<name>.previous.log`, replacing the one before.
 * Throws when the line cannot be kept, which the caller has to survive.
 */
export function appendLog(root: string, name: string, line: string) {
  const directory = join(root, 'logs')
  const file = join(directory, name + '.log')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
  if (size >= largestBytes) renameSync(file, join(directory, name + '.previous.log'))
  appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 })
}
