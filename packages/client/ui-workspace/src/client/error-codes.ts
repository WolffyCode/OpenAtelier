/**
 * The codes of workspace navigation's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the package throws is defined here, once.
 * @module
 */

/** Host navigation is off, another plugin owns navigation, or the navigation service is gone. */
export const WORKSPACE_NAVIGATION_UNAVAILABLE = 'WORKSPACE_NAVIGATION_UNAVAILABLE'
