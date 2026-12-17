/**
 * The codes of the theme's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the package throws is defined here, once.
 * @module
 */

/** No theme of that id is registered. */
export const THEME_NOT_FOUND = 'THEME_NOT_FOUND'
/** The deployment does not offer that built-in preference. */
export const THEME_UNSUPPORTED_PREFERENCE = 'THEME_UNSUPPORTED_PREFERENCE'
