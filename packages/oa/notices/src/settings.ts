/** The notices' part of the Host's user settings, shared by both halves of the plugin. */

/** The profile entry the plugin is mounted under, which is the namespace its settings are kept in. */
export const NOTICES_SETTINGS_NAMESPACE = 'oa-notices'

/** Which notices also go to the system's notification center: none, the ones needing the user, or the news as well. */
export const OUTSIDE_MODES = ['off', 'action', 'all'] as const
/** One of {@link OUTSIDE_MODES}. */
export type OutsideMode = typeof OUTSIDE_MODES[number]
/** What holds until the user picks another. */
export const DEFAULT_OUTSIDE_MODE: OutsideMode = 'action'
