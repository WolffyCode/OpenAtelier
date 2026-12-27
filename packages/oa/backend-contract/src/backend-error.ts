/** Takes errors apart for the way between processes, and puts them together again. */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { BackendError } from './errors.ts'
import type { WireFailure } from './wire.ts'

/** The fields of a `BackendError`. */
export type BackendErrorFields = Omit<BackendError, 'name' | 'stack' | 'cause'>

/**
 * Makes an error that carries the given fields.
 * @param fields - `message` and whatever else the original error carried.
 * @returns an error with all of them.
 */
export function createBackendError(fields: BackendErrorFields): BackendError {
  return Object.assign(/* plain-error: Callers read its fields, as its class stays behind. */ new Error(fields.message), fields)
}

/** @returns the value as JSON has it; undefined for one JSON cannot hold. */
function jsonOf(value: unknown): JsonValue | undefined {
  try {
    const { held } = JSON.parse(JSON.stringify({ held: value })) as { held?: JsonValue }
    return held
  } catch (_circularOrBigInt) {
    return undefined
  }
}

/**
 * Takes an error apart. No list says which fields pass, so one that a later Paseo adds arrives too. Its cause stays: an error
 * of the connection names the socket.
 * @param error - what a call threw.
 * @returns its message and every other field that JSON can hold.
 */
export function failureOf(error: unknown): WireFailure {
  if (!(error instanceof Error)) return { message: String(error) }
  const { cause: _cause, ...told } = error
  const fields = Object.entries(told).flatMap(([name, value]) => {
    const held = jsonOf(value)
    return held === undefined ? [] : [[name, held] as const]
  })
  return { ...Object.fromEntries(fields), message: error.message }
}

/**
 * Puts an error together again in the caller's process.
 * @param failure - what `failureOf` gave.
 * @returns an error with the same fields.
 */
export function errorOf(failure: WireFailure): BackendError {
  const { message } = failure
  return createBackendError({ ...failure, message: typeof message === 'string' ? message : '' })
}
