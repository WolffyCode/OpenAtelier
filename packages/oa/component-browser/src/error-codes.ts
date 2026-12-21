/**
 * The codes of the browser tab's expected failures, each thrown as a `HarnessError` with one of these (dsh-error-handling).
 * Every code this package throws is defined here, once.
 * @module
 */

/** A page was to be shown in a container that is not in the document. */
export const OA_BROWSER_VIEWPORT_MISSING = 'OA_BROWSER_VIEWPORT_MISSING'
/** A desktop guest was to be attached while no container is mounted for it. */
export const OA_BROWSER_GUEST_WITHOUT_VIEWPORT = 'OA_BROWSER_GUEST_WITHOUT_VIEWPORT'
