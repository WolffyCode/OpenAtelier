import type { ErrorCode } from '@openatelier/contracts-backend'

export const retryMs = 1500

/** After these the plug-in catalog is delivered again, and with it the next attempt. */
const followedByCatalog: ReadonlySet<string> = new Set<ErrorCode>([
  'oa:error.offline', 'oa:error.disconnected', 'oa:error.forbidden', 'oa:error.cancelled',
])

/** @returns Whether a lost stream or call is worth repeating on a connection that is still there. */
export function canRetry(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error) || typeof error.code !== 'string') return true
  return !followedByCatalog.has(error.code)
}
