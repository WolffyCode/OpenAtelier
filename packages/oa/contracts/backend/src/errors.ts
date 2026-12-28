/** Failures safe to report outside the service. */
const messages = {
  'oa:error.invalid': 'Invalid request',
  'oa:error.unauthorized': 'Authentication required',
  'oa:error.forbidden': 'Access denied',
  'oa:error.not-found': 'Resource not found',
  'oa:error.conflict': 'Conflicting request',
  'oa:error.unsupported': 'Unsupported operation',
  'oa:error.unavailable': 'Resource unavailable',
  'oa:error.offline': 'Service offline',
  'oa:error.timeout': 'Request timed out',
  'oa:error.unconfirmed': 'Check the outcome before retrying',
  'oa:error.rejected': 'Request rejected',
  'oa:error.cancelled': 'Request cancelled',
  'oa:error.overflow': 'Subscription backlog exceeded',
  'oa:error.internal': 'Internal service error',
} as const

/** A lost write receipt has its own code, distinct from rejection. */
export type ErrorCode = keyof typeof messages
/** Only these fields travel with a failed result or subscription. */
export type PublicError = { code: ErrorCode; message: string }

/** Supply only public text. Never pass a provider exception as the message. */
export class BackendError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message?: string) {
    super(message ?? messages[code])
    this.code = code
  }
}

/**
 * @param error - A failure at the service boundary.
 * @returns A public explanation without private exception details.
 */
export function publicError(error: unknown): PublicError {
  if (error instanceof BackendError && Object.hasOwn(messages, error.code)) {
    return { code: error.code, message: error.message }
  }
  return { code: 'oa:error.internal', message: messages['oa:error.internal'] }
}
