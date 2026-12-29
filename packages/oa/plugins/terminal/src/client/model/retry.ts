import { BackendError, type ErrorCode } from '@openatelier/contracts-backend'

export const retryMs = 1500

/** After these the plug-in catalog is delivered again, and with it the next attempt. */
const followedByCatalog: readonly ErrorCode[] = ['oa:error.offline', 'oa:error.forbidden', 'oa:error.cancelled']

/** @returns Whether a lost stream or call is worth repeating on a connection that is still there. */
export function canRetry(error: unknown) {
  return !(error instanceof BackendError && followedByCatalog.includes(error.code))
}
