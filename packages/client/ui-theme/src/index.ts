/** Host registration for the browser theme preference and pre-plugin palette. */
import type {} from '@deepseek-ai/dsh-settings'

import type { Volatile } from '@deepseek-ai/cordis'
import type { AppearanceOverrides, ThemePreference } from './theme-settings.ts'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_CODE_LOOK, type CodeThemeId } from '@deepseek-ai/dsh-util-code-language'

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { bootThemeInjections } from './boot-theme.ts'
import {
  allowedPreference, allowedPreferencesSchema, codeThemeSchema, DEFAULT_PREFERENCE, FONT_SIZE_SPECS, fontSizeSchema,
  offeredPreferences, overridesSchema,
  THEME_PREFERENCES, THEME_SETTINGS_NAMESPACE,
} from './theme-settings.ts'

export {
  DEFAULT_FONT_SIZE, DEFAULT_PREFERENCE, FONT_SIZE_FIELD, FONT_SIZE_MAX, FONT_SIZE_MIN,
  THEME_PREFERENCE_FIELD, THEME_PREFERENCES, THEME_SETTINGS_NAMESPACE,
  type ThemePreference, type ThemeSettings,
} from './theme-settings.ts'

/** Runtime preferences projected to the browser. */
export interface Config {
  /** Browser palette preference. */
  preference: Volatile<ThemePreference>
  /** Preferences the deployment offers; only the layers beneath the user's count ({@link offeredPreferences}). */
  allowedPreferences: Volatile<ThemePreference[]>
  /** Size of buttons, lists and menus in pixels. */
  interfaceFontSize: Volatile<number>
  /** Browser font size in pixels. */
  fontSize: Volatile<number>
  /** Font size of code, files, changes and the terminal in pixels. */
  codeFontSize: Volatile<number>
  /** Interface and body text font list; `''` keeps the built-in stack. */
  textFontFamily: Volatile<string>
  /** Code font list; `''` keeps the built-in stack. */
  codeFontFamily: Volatile<string>
  /** Theme code is highlighted in. */
  codeTheme: Volatile<CodeThemeId>
  /** Whether lines of code and of changes carry their number. */
  codeLineNumbers: Volatile<boolean>
  /** Whether long lines of code wrap until the reader switches a block. */
  codeWrap: Volatile<boolean>
  /** What single components set for themselves, by component id; an absent item follows the public one. */
  overrides: Volatile<AppearanceOverrides>
}

/** Live theme and typography preferences. */
export const Config = z.object({
  preference: z.union([...THEME_PREFERENCES]).default(DEFAULT_PREFERENCE).volatile(),
  allowedPreferences: allowedPreferencesSchema().volatile(),
  interfaceFontSize: fontSizeSchema(FONT_SIZE_SPECS.interface).volatile(),
  fontSize: fontSizeSchema(FONT_SIZE_SPECS.text).volatile(),
  codeFontSize: fontSizeSchema(FONT_SIZE_SPECS.code).volatile(),
  textFontFamily: z.string().default('').volatile(),
  codeFontFamily: z.string().default('').volatile(),
  codeTheme: codeThemeSchema().volatile(),
  codeLineNumbers: z.boolean().default(DEFAULT_CODE_LOOK.lineNumbers).volatile(),
  codeWrap: z.boolean().default(DEFAULT_CODE_LOOK.wrap).volatile(),
  overrides: overridesSchema().volatile(),
})

/** Supply the current palette before browser plugins start.
 * @param ctx Host plugin context.
 * @param config Validated live theme preferences.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  ctx.on('webserver/index-inject', (table) => {
    const descriptor = ctx.get('settings')?.describe().find(row => row.ns === THEME_SETTINGS_NAMESPACE)
    const offered = offeredPreferences(descriptor?.base)
    table.push(...bootThemeInjections(allowedPreference(config.preference.get(), offered), {
      interface: config.interfaceFontSize.get(),
      text: config.fontSize.get(),
      code: config.codeFontSize.get(),
    }, {
      text: config.textFontFamily.get(),
      code: config.codeFontFamily.get(),
    }))
  }, { prepend: true })
}
