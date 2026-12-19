/**
 * The codes of the canvas's expected failures, each thrown as a `HarnessError` with one of these (dsh-error-handling).
 * Every code the canvas throws is defined here, once.
 * @module
 */

/** The Host refused a write: a record it names is missing, closed or already there, or the change breaks a record rule. */
export const OA_CANVAS_WRITE_REFUSED = 'OA_CANVAS_WRITE_REFUSED'
/** A write came after the later writes of its window went in without it; it is refused, not applied over them. */
export const OA_CANVAS_WRITE_STALE = 'OA_CANVAS_WRITE_STALE'
/** A write's ticket is malformed, or numbers it further ahead of its window's writes than a window sends; nothing of it is applied. */
export const OA_CANVAS_WRITE_TICKET_REFUSED = 'OA_CANVAS_WRITE_TICKET_REFUSED'
/** A component state does not fit its kind's schema. */
export const OA_CANVAS_INVALID_STATE = 'OA_CANVAS_INVALID_STATE'
/** The canvas asked for is not open, or is gone. */
export const OA_CANVAS_NOT_FOUND = 'OA_CANVAS_NOT_FOUND'
/** Picking or arriving requires a scene registered by the source tab. */
export const OA_CANVAS_LINK_ITEM_MISSING = 'OA_CANVAS_LINK_ITEM_MISSING'
/** A kind declared two rules for the same scene. */
export const OA_CANVAS_DUPLICATE_LINK_SCENE = 'OA_CANVAS_DUPLICATE_LINK_SCENE'
/** A kind already has a type of the same priority registered. */
export const OA_CANVAS_TYPE_ALREADY_EXISTS = 'OA_CANVAS_TYPE_ALREADY_EXISTS'
/** A call to the Host's canvas store failed, or its follow stream ended before the opening snapshot. */
export const OA_CANVAS_STORE_FAILED = 'OA_CANVAS_STORE_FAILED'
/** A write did not reach the Host (it is away or the connection dropped); the window keeps it and sends it later. */
export const OA_CANVAS_HOST_UNREACHABLE = 'OA_CANVAS_HOST_UNREACHABLE'
/** Too many writes already wait for the Host; the one more reverted. */
export const OA_CANVAS_OUTBOX_FULL = 'OA_CANVAS_OUTBOX_FULL'
/** The Host's canvas store is not open yet, or no longer. */
export const OA_CANVAS_STORE_UNAVAILABLE = 'OA_CANVAS_STORE_UNAVAILABLE'
