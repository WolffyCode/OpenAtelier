import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'

const largestBytes = 4 * 1024 * 1024

/** @returns A replacement for `console.error` that writes to `logs/backend.log` and keeps one older file beside it. */
export function keepReports(root: string) {
  const directory = join(root, 'logs')
  const file = join(directory, 'backend.log')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  return (...values: unknown[]) => {
    try {
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
      if (size >= largestBytes) renameSync(file, join(directory, 'backend.previous.log'))
      appendFileSync(file, `${new Date().toISOString()} ${format(...values)}\n`, { mode: 0o600 })
    } catch {
      // A full disk must not stop the application, and there is nowhere left to say so.
    }
  }
}
