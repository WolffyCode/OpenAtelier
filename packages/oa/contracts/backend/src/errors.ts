import type { AgentSnapshotPayload } from '@getpaseo/protocol/messages'

const messages = {
  'oa:error.invalid': 'Invalid request',
  'oa:error.unauthorized': 'Authentication required',
  'oa:error.forbidden': 'Access denied',
  'oa:error.not-found': 'Resource not found',
  'oa:error.conflict': 'Conflicting request',
  'oa:error.unsupported': 'Unsupported operation',
  'oa:error.unavailable': 'Resource unavailable',
  'oa:error.disconnected': 'Connection lost',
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

/** A conversation error crosses the wire as data, not as a particular Error subclass. */
export interface RemoteError {
  name: string
  message: string
  code?: string
  serverId?: string
  outcome?: string
  agent?: AgentSnapshotPayload
  cause?: unknown
  [field: string]: unknown
}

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
export function publicError(error: unknown): { code: ErrorCode; message: string } {
  if (error instanceof BackendError && Object.hasOwn(messages, error.code)) {
    return { code: error.code, message: error.message }
  }
  return { code: 'oa:error.internal', message: messages['oa:error.internal'] }
}

/** Error.message and Error.cause are usually non-enumerable. */
export function remoteError(error: unknown): RemoteError {
  if (!error || typeof error !== 'object') return { name: 'Error', message: String(error) }
  const fields = Object.fromEntries(Object.getOwnPropertyNames(error).map(key => [key, Reflect.get(error, key)]))
  const name = 'name' in error && typeof error.name === 'string' ? error.name : 'Error'
  const message = 'message' in error && typeof error.message === 'string' ? error.message : String(error)
  if (fields.cause instanceof Error) fields.cause = remoteError(fields.cause)
  return { ...fields, name, message }
}

export function restoreError(value: RemoteError): Error & RemoteError {
  const error = new Error(value.message) as Error & RemoteError
  for (const [key, field] of Object.entries(value)) {
    const nested = key === 'cause' && field && typeof field === 'object' && 'name' in field && 'message' in field
    Object.defineProperty(error, key, {
      value: nested ? restoreError(field as RemoteError) : field, enumerable: true, writable: true, configurable: true,
    })
  }
  return error
}
