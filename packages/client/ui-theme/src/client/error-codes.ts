/**
 * The codes of the theme's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the package throws is defined here, once.
 * @module
 */

/** No theme of that id is registered. */
export const THEME_NOT_FOUND = 'THEME_NOT_FOUND'
/** The deployment does not offer that built-in preference. */
export const THEME_UNSUPPORTED_PREFERENCE = 'THEME_UNSUPPORTED_PREFERENCE'
/** A component of that id draws by the appearance settings already. */
export const APPEARANCE_COMPONENT_EXISTS = 'APPEARANCE_COMPONENT_EXISTS'
/** No component of that id draws by the appearance settings. */
export const APPEARANCE_COMPONENT_UNKNOWN = 'APPEARANCE_COMPONENT_UNKNOWN'
/** The component did not say it draws by that item, or the item belongs to the whole window. */
export const APPEARANCE_ITEM_UNKNOWN = 'APPEARANCE_ITEM_UNKNOWN'
/** The value is outside what the item accepts. */
export const APPEARANCE_VALUE_INVALID = 'APPEARANCE_VALUE_INVALID'
