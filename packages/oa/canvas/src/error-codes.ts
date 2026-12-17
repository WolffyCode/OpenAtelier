/**
 * The codes of the canvas's expected failures, each thrown as a `HarnessError` with one of these (dsh-error-handling).
 * Every code the canvas throws is defined here, once.
 * @module
 */

/** The Host refused a write: a record it names is missing, closed or already there, or the change breaks a record rule. */
export const CANVAS_WRITE_REFUSED = 'CANVAS_WRITE_REFUSED'
/** A component state does not fit its kind's schema. */
export const CANVAS_INVALID_STATE = 'CANVAS_INVALID_STATE'
/** The canvas asked for is not open, or is gone. */
export const CANVAS_NOT_FOUND = 'CANVAS_NOT_FOUND'
/** A kind already has a type of the same priority registered. */
export const CANVAS_TYPE_ALREADY_EXISTS = 'CANVAS_TYPE_ALREADY_EXISTS'
/** A call to the Host's canvas store failed, or its follow stream ended before the opening snapshot. */
export const CANVAS_STORE_FAILED = 'CANVAS_STORE_FAILED'
/** The Host's canvas store is not open yet, or no longer. */
export const CANVAS_STORE_UNAVAILABLE = 'CANVAS_STORE_UNAVAILABLE'
