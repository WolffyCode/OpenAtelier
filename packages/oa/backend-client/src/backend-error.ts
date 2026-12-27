/** Rebuilds the error of a failed call from its fields. */
import type { BackendError } from '@openatelier/backend-contract'

/** The fields of a `BackendError` as they pass between processes. */
export type BackendErrorFields = Omit<BackendError, 'name' | 'stack' | 'cause'>

/**
 * Makes an error that carries the given fields.
 * @param fields - `message` and whatever else the original error carried.
 * @returns an error with all of them.
 */
export function createBackendError(fields: BackendErrorFields): BackendError {
  return Object.assign(/* plain-error: Callers read its fields, as its class stays behind. */ new Error(fields.message), fields)
}
