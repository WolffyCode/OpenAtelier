/**
 * The search preferences of every workspace, kept in browser storage and
 * shared by every Session and pane whose workspace root is the same.
 *
 * The storage value maps a normalized workspace root to the fields the reader
 * changed there. A field equal to its default is left out of the entry, a root
 * the reader never changed has no entry, and a change back to the defaults
 * removes its entry, so the defaults of a later build reach every field the
 * reader left alone. Storage
 * holds whatever an earlier build or the reader wrote: each entry is read
 * through {@link readSearchPreferences} rather than trusted.
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  changedSearchPreferences, defaultSearchPreferences, readSearchPreferences, type WorkspaceSearchPreferences,
} from './search-rules.ts'

/**
 * The localStorage key the preferences of every workspace are stored under.
 *
 * Each entry holds whichever of `rules`, `showHidden`, and `respectGitignore`
 * differ from their defaults. Every field is optional on read:
 * {@link readSearchPreferences} gives a missing or mistyped one its current
 * default and reads the others as usual. A change that an earlier build would
 * misread takes a new key.
 */
export const SEARCH_PREFERENCES_KEY = 'dsh.sidebar-files.workspace-search.v1'

/**
 * The storage key of one workspace root: the root as the Host reports it, with
 * trailing `/` and `\` removed except the one that makes a filesystem root
 * (`/`, `C:\`, `C:/`). Case and separators are otherwise kept, so two
 * spellings of one directory keep separate preferences.
 * @param cwd - the Session's working directory.
 * @returns the key its preferences are stored under.
 */
export function workspaceKey(cwd: string): string {
  const trimmed = cwd.replace(/[/\\]+$/, '')
  if (trimmed === '') return cwd.slice(0, 1)
  if (/^[A-Za-z]:$/.test(trimmed) && cwd.length > trimmed.length) return cwd.slice(0, 3)
  return trimmed
}

/**
 * One stored entry, without trusting the stored value's type.
 * @param stored - the storage value, as rehydrated.
 * @param key - a workspace key.
 * @returns the entry's value, or `undefined` when the value is not an object or has no such entry.
 */
function storedEntry(stored: unknown, key: string): unknown {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored) || !Object.hasOwn(stored, key)) return undefined
  return Object.getOwnPropertyDescriptor(stored, key)?.value
}

/** The search preferences of every workspace root. */
export interface WorkspaceSearchPreferenceBook {
  /**
   * Observe one root's preferences. The same root, by its {@link workspaceKey},
   * gets the same source, and its snapshot keeps its reference until that
   * root's preferences change.
   * @param cwd - the Session's working directory.
   * @returns the source.
   */
  readonly source: (cwd: string) => HostObservable<WorkspaceSearchPreferences>
  /**
   * Change the reader's choice for one root: the fields the patch names
   * replace those of the root's current preferences, read at the call; the
   * entry keeps only the fields that differ from the defaults, and is removed
   * when none does.
   * @param cwd - the Session's working directory.
   * @param patch - any of the exclusion rules, the hidden-entry choice, and the `.gitignore` choice.
   */
  readonly update: (cwd: string, patch: Partial<WorkspaceSearchPreferences>) => void
  /** What a root the reader never changed gets. */
  readonly defaults: HostObservable<WorkspaceSearchPreferences>
  /** Give the roots the reader never changed something else. @param defaults - what they get. */
  readonly setDefaults: (defaults: WorkspaceSearchPreferences) => void
}

/**
 * Keep the preferences of every workspace root in one persisted store.
 * @param store - the persisted store; its rehydrated value may be anything JSON can hold.
 * @param initial - what a root the reader never changed gets until it is given something else.
 * @returns the preferences by workspace root.
 */
export function createSearchPreferenceBook(
  store: SnapshotStore<unknown>, initial: WorkspaceSearchPreferences = defaultSearchPreferences(),
): WorkspaceSearchPreferenceBook {
  const defaults = createSnapshotStore(initial)
  const sources = new Map<string, HostObservable<WorkspaceSearchPreferences>>()
  const source = (cwd: string): HostObservable<WorkspaceSearchPreferences> => {
    const key = workspaceKey(cwd)
    const known = sources.get(key)
    if (known !== undefined) return known
    let seen: { readonly raw: unknown; readonly base: WorkspaceSearchPreferences; readonly preferences: WorkspaceSearchPreferences }
      | undefined
    const created: HostObservable<WorkspaceSearchPreferences> = {
      getSnapshot: () => {
        const raw = storedEntry(store.getSnapshot(), key)
        const base = defaults.getSnapshot()
        if (seen === undefined || seen.raw !== raw || seen.base !== base) {
          seen = { raw, base, preferences: raw === undefined ? base : readSearchPreferences(raw, base) }
        }
        return seen.preferences
      },
      subscribe: (listener) => {
        const releases = [store.subscribe(listener), defaults.subscribe(listener)]
        return () => { for (const release of releases) release() }
      },
    }
    sources.set(key, created)
    return created
  }
  return {
    source,
    defaults,
    setDefaults(next) {
      if (JSON.stringify(next) !== JSON.stringify(defaults.getSnapshot())) defaults.set(next)
    },
    update(cwd, patch) {
      const preferences = { ...source(cwd).getSnapshot(), ...patch }
      const key = workspaceKey(cwd)
      const stored = store.getSnapshot()
      const entries = typeof stored === 'object' && stored !== null && !Array.isArray(stored)
        ? Object.entries(stored).filter(([name]) => name !== key)
        : []
      const changed = changedSearchPreferences(preferences, defaults.getSnapshot())
      if (changed !== undefined) entries.push([key, changed])
      store.set(Object.fromEntries(entries))
    },
  }
}
