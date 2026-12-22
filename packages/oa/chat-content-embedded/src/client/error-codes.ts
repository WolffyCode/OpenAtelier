/**
 * The codes of the embedded conversation content's expected failures, each thrown as a `HarnessError`
 * (dsh-error-handling). Every code the package throws is defined here, once.
 * @module
 */

/** The content shows Session targets only; plugins may add other conversation target kinds. */
export const OA_EMBEDDED_UNSUPPORTED_TARGET = 'OA_EMBEDDED_UNSUPPORTED_TARGET'

/** A blank conversation in the directory picked does not have everything the user had set; the message says what. */
export const OA_EMBEDDED_SETTINGS_LOST = 'OA_EMBEDDED_SETTINGS_LOST'

/** The directory cannot change now: a setting, command or message of the conversation is still under way. */
export const OA_EMBEDDED_DIRECTORY_BUSY = 'OA_EMBEDDED_DIRECTORY_BUSY'

/** The change of directory took too long and was given up; the conversation is where it was. */
export const OA_EMBEDDED_DIRECTORY_TIMEOUT = 'OA_EMBEDDED_DIRECTORY_TIMEOUT'
