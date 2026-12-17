/**
 * The codes of the host list's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the package throws is defined here, once.
 * @module
 */

/** `OA_DATA_ROOT` is not an absolute application data directory. */
export const OA_HOST_ROOT_INVALID = 'OA_HOST_ROOT_INVALID'
/** The Host could not tell this machine's identity. */
export const OA_HOST_IDENTITY_FAILED = 'OA_HOST_IDENTITY_FAILED'
