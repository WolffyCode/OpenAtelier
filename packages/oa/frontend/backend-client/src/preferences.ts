/** The last choices, shared by all windows in the same way as the canvas. */
import {
  applyPreferences, methods, parsePreferencesFeed, type Backend, type PreferenceEdit, type PreferencesFeed,
} from '@openatelier/contracts-backend'
import { SharedRecords, type SharedModel } from './shared.ts'

type PreferencesBackend = Pick<Backend, typeof methods.readPreferences | typeof methods.editPreferences>

const preferences: SharedModel<PreferencesBackend, PreferencesFeed, PreferenceEdit> = {
  read: backend => backend[methods.readPreferences](),
  write: (backend, batch) => backend[methods.editPreferences](batch),
  parse: parsePreferencesFeed,
  apply: applyPreferences,
  // Each of them is one click of the user.
  compact: edits => edits,
}

export class PreferenceRecords extends SharedRecords<PreferencesBackend, PreferencesFeed, PreferenceEdit> {
  constructor(display: (value: PreferencesFeed) => void, report: (error: unknown, isUndone?: boolean) => void) {
    super(preferences, display, report)
  }
}
