/** Codes of the plugin market's errors. @module */

/** The other side answered something else than the file. */
export const OA_PLUGIN_DOWNLOAD_REFUSED = 'OA_PLUGIN_DOWNLOAD_REFUSED'
/** Nothing arrived for too long. */
export const OA_PLUGIN_DOWNLOAD_STALLED = 'OA_PLUGIN_DOWNLOAD_STALLED'
/** More arrived than a file of its kind may have. */
export const OA_PLUGIN_DOWNLOAD_TOO_LARGE = 'OA_PLUGIN_DOWNLOAD_TOO_LARGE'
/** What is kept on disk cannot be read, and is left as it is. */
export const OA_PLUGIN_RECORDS_DAMAGED = 'OA_PLUGIN_RECORDS_DAMAGED'
/** The deployment names a signing key that is none. */
export const OA_PLUGIN_BAD_KEY = 'OA_PLUGIN_BAD_KEY'
/** A step of an installation ended with a reason to show. */
export const OA_PLUGIN_STEP_FAILED = 'OA_PLUGIN_STEP_FAILED'
/** Something that is not there, or not any more, was asked for. */
export const OA_PLUGIN_NOT_THERE = 'OA_PLUGIN_NOT_THERE'
/** The deployment gives no folder for the application's data. */
export const OA_PLUGIN_NO_DATA_ROOT = 'OA_PLUGIN_NO_DATA_ROOT'
