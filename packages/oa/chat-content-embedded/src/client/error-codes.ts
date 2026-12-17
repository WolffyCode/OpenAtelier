/**
 * The codes of the embedded conversation content's expected failures, each thrown as a `HarnessError`
 * (dsh-error-handling). Every code the package throws is defined here, once.
 * @module
 */

/** The content shows Session targets only; plugins may add other conversation target kinds. */
export const OA_EMBEDDED_UNSUPPORTED_TARGET = 'OA_EMBEDDED_UNSUPPORTED_TARGET'
