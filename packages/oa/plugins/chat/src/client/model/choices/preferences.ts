import { remoteError, type PreferenceEdit, type Preferences } from '@openatelier/contracts-backend'
import type { ChoicesCommands, ChoicesState, PartHost } from '../types.ts'

type Tab = Parameters<NonNullable<ChoicesCommands['bindPreferences']>>[0]

/** Each mounted tab owns its stream. */
export function preferenceBindings(host: PartHost<ChoicesState>, receive: (value: Preferences) => void) {
  const bindings = new Map<Tab, () => void>()
  function bindPreferences(tab: Tab) {
    const feed = tab.readPreferences()
    function stop() {
      if (!bindings.delete(tab)) return
      void feed.release()
    }
    bindings.set(tab, stop)
    async function follow() {
      try {
        for await (const value of feed) {
          if (!bindings.has(tab)) break
          receive(value.records)
        }
      } catch (error) {
        if (bindings.has(tab)) host.write({ error: remoteError(error) })
      } finally { stop() }
    }
    void follow()
    return stop
  }
  function remember(edit: PreferenceEdit) {
    const tab = bindings.keys().next().value
    if (tab) void tab.editPreferences(edit).catch((error) => {
      if (bindings.has(tab)) host.write({ error: remoteError(error) })
    })
  }
  return { bindPreferences, remember, dispose() { for (const stop of bindings.values()) stop() } }
}
