/**
 * The codes of file references's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the package throws is defined here, once.
 * @module
 */

/** Another plugin already decides which conversation file references go into. */
export const REFERENCE_CHAT_CHOOSER_ALREADY_EXISTS = 'REFERENCE_CHAT_CHOOSER_ALREADY_EXISTS'
/** The file reference cannot be made, so there is nothing to insert. */
export const REFERENCE_INSERTION_UNAVAILABLE = 'REFERENCE_INSERTION_UNAVAILABLE'
