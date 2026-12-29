import { format } from 'node:util'
import { appendLog } from '@openatelier/backend-core-guard'

/** @returns A replacement for `console.error` that writes to `logs/backend.log`. */
export function keepReports(root: string) {
  return (...values: unknown[]) => {
    try { appendLog(root, 'backend', format(...values)) } catch {
      // A full disk must not stop the application, and there is nowhere left to say so.
    }
  }
}
