/** Startup policy for optional Electron shell preferences, independent of the Host. */
import {
  DesktopSettingsFile, type DesktopBackgroundPreferences, type DesktopSettingsField, type DesktopSettingsFileError,
  type DesktopUpdatePreferences,
} from './settings-file.ts'

/** Resolved shell preferences; a failure of one field does not disable the others. */
export interface DesktopSettings {
  readonly updates: Pick<DesktopUpdatePreferences, 'allowTestAuthPopupWindow'>
  readonly background: DesktopBackgroundPreferences
}

/** What applies where the file says nothing, or nothing valid. */
const DEFAULTS = { allowTestAuthPopupWindow: false, keepsRunning: true }

/**
 * Initialize the shared document explicitly at startup, then resolve the shell's own preferences.
 * @param userData - Electron userData, independent of DSH_HOME.
 * @returns Validated preferences, or their defaults with a diagnostic on failure; changes require restart.
 */
export async function readDesktopSettings(userData: string): Promise<DesktopSettings> {
  const file = new DesktopSettingsFile(userData)
  const result = await file.initialize()
  const report = (error: DesktopSettingsFileError): void => {
    try { console.warn(`desktop settings: ${file.path}: using defaults because settings could not be loaded`, error) } catch (_logError) {
      // Optional shell settings keep their defaults even when diagnostic output is unavailable.
    }
  }
  if (result.kind === 'error') report(result.error)
  const resolve = (preference: DesktopSettingsField<boolean> | undefined, fallback: boolean): boolean => {
    if (preference?.kind === 'invalid') report(preference.error)
    return preference?.kind === 'valid' ? preference.value : fallback
  }
  const fields = result.kind === 'ready' ? result.fields : undefined
  return {
    updates: { allowTestAuthPopupWindow: resolve(fields?.allowTestAuthPopupWindow, DEFAULTS.allowTestAuthPopupWindow) },
    background: { keepsRunning: resolve(fields?.keepsRunning, DEFAULTS.keepsRunning) },
  }
}
