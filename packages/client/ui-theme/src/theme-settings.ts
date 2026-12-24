/** Theme preferences stored in the Host user-settings document. */

import z from '@deepseek-ai/schemastery'
import { CODE_THEMES, DEFAULT_CODE_LOOK, type CodeThemeId } from '@deepseek-ai/dsh-util-code-language'

/** Built-in preferences accepted at the registry and settings boundaries. */
export const THEME_PREFERENCES = ['light', 'dark', 'system'] as const

/** Settings namespace owned by the theme plugin. */
export const THEME_SETTINGS_NAMESPACE = 'ui-theme'

/** Field carrying the selected built-in theme preference. */
export const THEME_PREFERENCE_FIELD = 'preference'

/** Field carrying the built-in preferences the Appearance row offers. */
export const ALLOWED_PREFERENCES_FIELD = 'allowedPreferences'

/** Field carrying the conversation content font size. */
export const FONT_SIZE_FIELD = 'fontSize'

/** Theme preference persisted by the product Appearance row. */
export type ThemePreference = typeof THEME_PREFERENCES[number]

/** Default preference when the user-settings document has no override. */
export const DEFAULT_PREFERENCE: ThemePreference = 'system'

/** Smallest accepted content font size (px). */
export const FONT_SIZE_MIN = 10

/** Largest accepted content font size (px). */
export const FONT_SIZE_MAX = 22

/** Content font size when the user-settings document has no override (px). */
export const DEFAULT_FONT_SIZE = 14

/** Roles with a font list of their own. */
export const FONT_ROLES = ['text', 'code'] as const

/** One role with a font list: interface and body text, or code. */
export type FontRole = typeof FONT_ROLES[number]

/** Roles with a font size of their own. */
export const FONT_SIZE_ROLES = ['interface', 'text', 'code'] as const

/** One role with a font size: the interface around the content, body text, or code. */
export type FontSizeRole = typeof FONT_SIZE_ROLES[number]

/** Settings field, body variable, and accepted integer px range of one role's font size. */
export interface FontSizeSpec {
  /** Settings field carrying the size. */
  field: string
  /** Body variable carrying the size in px. */
  variable: string
  /** Smallest accepted size. */
  min: number
  /** Largest accepted size. */
  max: number
  /** Size when the user-settings document has no override. */
  default: number
}

/**
 * Font sizes by role. `interface` is the size of buttons, lists and menus; `text` is the conversation content size;
 * `code` is the size of code, files, changes and the terminal (inline code stays 1px larger).
 */
export const FONT_SIZE_SPECS = {
  interface: { field: 'interfaceFontSize', variable: '--oa-shell-font-size', min: 11, max: 18, default: 13 },
  text: { field: FONT_SIZE_FIELD, variable: '--dsh-content-font-size', min: FONT_SIZE_MIN, max: FONT_SIZE_MAX, default: DEFAULT_FONT_SIZE },
  code: { field: 'codeFontSize', variable: '--dsh-code-font-size', min: 10, max: 20, default: 12 },
} as const satisfies Record<FontSizeRole, FontSizeSpec>

/** Integer px font sizes by role. */
export type FontSizes = Readonly<Record<FontSizeRole, number>>

/** Default font sizes by role. */
export const DEFAULT_FONT_SIZES: FontSizes = Object.freeze({
  interface: FONT_SIZE_SPECS.interface.default, text: FONT_SIZE_SPECS.text.default, code: FONT_SIZE_SPECS.code.default,
})

/** Settings field carrying each role's font-family list. */
export const FONT_FAMILY_FIELDS = {
  text: 'textFontFamily',
  code: 'codeFontFamily',
} as const satisfies Record<FontRole, string>

/** Settings field carrying what single components set for themselves. */
export const OVERRIDES_FIELD = 'overrides'

/**
 * What a component takes from the public settings unless it sets a value of its own, by item. The interface theme, font
 * and size are not among them: they are the whole window's.
 */
export interface InheritedValues {
  /** Body text size in px. */
  textFontSize: number
  /** Theme code is highlighted in. */
  codeTheme: CodeThemeId
  /** Normalized font list of code; `''` selects the built-in stack. */
  codeFontFamily: string
  /** Code size in px. */
  codeFontSize: number
  /** Whether lines of code and of changes carry their number. */
  codeLineNumbers: boolean
  /** Whether long lines of code wrap until the reader switches a block. */
  codeWrap: boolean
}

/** One item a component can take from the public settings or set for itself. */
export type InheritedItem = keyof InheritedValues

/** Values single components set for themselves, by component id; an item that is absent follows the public one. */
export type AppearanceOverrides = Readonly<Record<string, Readonly<Partial<InheritedValues>>>>

/**
 * Body variable carrying one role's normalized font list; the token sheet
 * places it ahead of that role's built-in stack.
 * @param kind - font role.
 * @returns the CSS custom property name.
 */
export function fontFamilyVariable(kind: FontRole): string {
  return `--dsh-font-family-${kind}`
}

/** Normalized CSS font-family lists by role; `''` selects the built-in stack. */
export type FontFamilies = Readonly<Record<FontRole, string>>

/** Durable theme section shared by the Host schema and the browser scope. */
export interface ThemeSettings {
  /** Selected built-in preference. */
  preference: ThemePreference
  /** Built-in preferences the deployment offers; read only from the layers beneath the user's ({@link offeredPreferences}). */
  allowedPreferences: ThemePreference[]
  /** Conversation content font size in px (integer within {@link FONT_SIZE_MIN}..{@link FONT_SIZE_MAX}). */
  fontSize: number
  /** Size of buttons, lists and menus in px (integer within the {@link FONT_SIZE_SPECS} `interface` range). */
  interfaceFontSize: number
  /** Code font size in px (integer within the {@link FONT_SIZE_SPECS} `code` range). */
  codeFontSize: number
  /** Interface and body text fonts placed before the built-in stack; `''` keeps the built-in stack. */
  textFontFamily: string
  /** Code fonts placed before the built-in code stack; `''` keeps the built-in stack. */
  codeFontFamily: string
  /** The theme code is highlighted in. */
  codeTheme: CodeThemeId
  /** Whether lines of code and of changes carry their number. */
  codeLineNumbers: boolean
  /** Whether long lines of code wrap until the reader switches a block. */
  codeWrap: boolean
  /** What single components set for themselves; only what was set is stored. */
  overrides: AppearanceOverrides
}

/**
 * Integer px schema for one role's font size.
 * @param spec - the role's range and default.
 * @returns the validated number schema.
 */
export function fontSizeSchema(spec: FontSizeSpec): z<number> {
  return z.number().step(1).min(spec.min).max(spec.max).default(spec.default)
}

/**
 * Non-empty list of offered built-in preferences, all three by default.
 * @returns the validated list schema.
 */
export function allowedPreferencesSchema(): z<ThemePreference[]> {
  return z.array(z.union([...THEME_PREFERENCES])).min(1).default([...THEME_PREFERENCES])
}

/**
 * Resolve the preference to apply. A stored preference the deployment no longer
 * offers falls back to the first offered one, so a deployment offering only
 * `dark` stays dark whatever an earlier release stored.
 * @param preference - stored preference.
 * @param allowedPreferences - offered preferences (non-empty).
 * @returns the preference to apply.
 */
export function allowedPreference(preference: ThemePreference, allowedPreferences: readonly ThemePreference[]): ThemePreference {
  if (allowedPreferences.includes(preference)) return preference
  return allowedPreferences[0] ?? preference
}

/**
 * The built-in preferences the deployment offers. Saving any theme setting stores the row's whole config in the
 * user's patch layer, which replaces the deployment's config of that row, so only the layers beneath the user's
 * (a settings descriptor's `base`) say what the deployment offers; the user's own copy of the field is never read.
 * @param base - the theme row's composed config beneath the user's patch layer.
 * @returns the offered preferences; all three when that config offers no valid list.
 */
export function offeredPreferences(base: unknown): readonly ThemePreference[] {
  const offered: unknown = typeof base === 'object' && base !== null ? Reflect.get(base, ALLOWED_PREFERENCES_FIELD) : undefined
  const isOfferedList = Array.isArray(offered) && offered.length > 0 && offered.every(isThemePreference)
  return isOfferedList ? offered : THEME_PREFERENCES
}

/**
 * Collect every role's size from a settings section.
 * @param section - accepted theme settings.
 * @returns integer px sizes by role.
 */
export function sectionFontSizes(section: ThemeSettings): FontSizes {
  return Object.freeze({ interface: section.interfaceFontSize, text: section.fontSize, code: section.codeFontSize })
}

/**
 * Whether one value is an accepted size for a role.
 * @param role - font role.
 * @param px - candidate size.
 * @returns true for an integer within the role's range.
 */
export function isFontSize(role: FontSizeRole, px: number): boolean {
  const spec = FONT_SIZE_SPECS[role]
  return Number.isInteger(px) && px >= spec.min && px <= spec.max
}

/**
 * One of the code themes.
 * @returns the validated schema.
 */
export function codeThemeSchema(): z<CodeThemeId> {
  return z.union(CODE_THEMES.map(({ id }) => id)).default(DEFAULT_CODE_LOOK.theme)
}

/**
 * What components set for themselves, by component id. Items have no defaults, so an absent one stays absent.
 * @returns the validated schema.
 */
export function overridesSchema(): z<AppearanceOverrides> {
  const { text, code } = FONT_SIZE_SPECS
  return z.dict(z.object({
    textFontSize: z.number().step(1).min(text.min).max(text.max),
    codeTheme: z.union(CODE_THEMES.map(({ id }) => id)),
    codeFontFamily: z.string(),
    codeFontSize: z.number().step(1).min(code.min).max(code.max),
    codeLineNumbers: z.boolean(),
    codeWrap: z.boolean(),
  })).default({})
}

/** Durable theme schema; also the wire envelope the browser scope validates against. */
export const ThemeSettingsSchema: z<ThemeSettings> = z.object({
  [THEME_PREFERENCE_FIELD]: z.union([...THEME_PREFERENCES]).default(DEFAULT_PREFERENCE),
  [ALLOWED_PREFERENCES_FIELD]: allowedPreferencesSchema(),
  [FONT_SIZE_FIELD]: fontSizeSchema(FONT_SIZE_SPECS.text),
  [FONT_SIZE_SPECS.interface.field]: fontSizeSchema(FONT_SIZE_SPECS.interface),
  [FONT_SIZE_SPECS.code.field]: fontSizeSchema(FONT_SIZE_SPECS.code),
  [FONT_FAMILY_FIELDS.text]: z.string().default(''),
  [FONT_FAMILY_FIELDS.code]: z.string().default(''),
  codeTheme: codeThemeSchema(),
  codeLineNumbers: z.boolean().default(DEFAULT_CODE_LOOK.lineNumbers),
  codeWrap: z.boolean().default(DEFAULT_CODE_LOOK.wrap),
  [OVERRIDES_FIELD]: overridesSchema(),
})

/** CSS Fonts generic and system family keywords, which must stay unquoted. */
const GENERIC_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif',
  'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont',
])

/**
 * Normalize user input into a CSS font-family list. Names are comma separated;
 * quotes, backslashes, angle brackets, and control characters are dropped, and
 * every non-generic name is double-quoted, so the result is always a valid list
 * safe to embed in inline CSS and boot scripts. Normalizing a result returns it unchanged.
 * @param value - user-entered or stored font list.
 * @returns the normalized list, or `''` when no family name remains.
 */
export function normalizeFontFamily(value: string): string {
  return value.split(',')
    .map(name => name.replace(/["'\\<>\u0000-\u001f\u007f]/gu, '').replace(/\s+/gu, ' ').trim())
    .filter(name => name !== '')
    .map(name => GENERIC_FAMILIES.has(name.toLowerCase()) ? name : `"${name}"`)
    .join(', ')
}

/**
 * Whether a value names one of the code themes.
 * @param value - candidate id.
 * @returns true for an id of `CODE_THEMES`.
 */
export function isCodeTheme(value: unknown): value is CodeThemeId {
  return CODE_THEMES.some(({ id }) => id === value)
}

/**
 * Narrow one wire or registry value to a persistable preference.
 * @param value - value crossing the settings or registry boundary.
 * @returns whether the value is a built-in preference.
 */
export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some(preference => preference === value)
}
