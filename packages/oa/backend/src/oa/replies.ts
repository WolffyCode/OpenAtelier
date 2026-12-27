import type { KernelStatus, OaCommandRoute } from '@openatelier/backend-contract'
import { messages } from './locales.ts'

/** @param json Print a structured error when requested.
 * @param code Machine-readable error category.
 * @param message Safe diagnostic for the caller.
 * @returns A completed command with no stdout.
 */
export function failure(json: boolean, code: string, message: string): OaCommandRoute {
  const text = json ? JSON.stringify({ error: { code, message } }) : message
  return { kind: 'done', exitCode: 1, stdout: '', stderr: text + '\n' }
}

/** @param status Current service status.
 * @returns Offline reason and log tail, without lines carrying credentials or endpoints.
 */
export function offlineNote(status: KernelStatus): string {
  if (status.state !== 'offline') return messages.offline
  const sensitive = /password|credential|token|secret|api.?key|authorization|:\/\/|\.sock\b|\b\d+\.\d+\.\d+\.\d+:|localhost:/iu
  const lines = status.logTail.filter(line => !sensitive.test(line))
  return [messages.offline, status.reason, ...lines].join('\n')
}
