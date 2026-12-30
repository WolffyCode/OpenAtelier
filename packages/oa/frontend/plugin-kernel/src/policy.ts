import { acceptsPoint, type PluginCatalog, type PluginManifest, type PluginRecord } from '@openatelier/contracts-plugin'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { type Candidate } from './actions.ts'
import type { Entry } from './registration.ts'

export function granted(record: PluginRecord, providers: PluginManifest[]) {
  const { manifest, grants } = record
  if (record.kind !== 'user' || !record.enabled || record.state !== 'active' || !record.digest ||
      !manifest.permissions.every(permission => grants?.includes(permission))) return false
  if (manifest.requires?.some(id => !providers.some(provider => provider.id === id))) return false
  const own = (point: string) => point.startsWith(manifest.id + '.')
  return manifest.contributes.every(({ kind, point, action }) => {
    if (!own(point)) {
      if (!grants?.includes(point) || !acceptsPoint(point, kind, providers)) return false
    }
    if (action && !own(action) && (!grants?.includes(action) || !acceptsPoint(action, 'action', providers))) return false
    return true
  })
}

export function candidate(item: Entry, tab?: TabRecord): Candidate<Entry> {
  const { plugin, contribution: c } = item
  // A default at an open extension point competes with user implementations. Public models remain protected.
  const tier = plugin.record.kind === 'public' && acceptsPoint(c.point, c.kind) ? 'official' : plugin.record.kind
  return {
    id: c.id,
    owner: item.owner,
    tier,
    priority: plugin.record.priority + (c.priority ?? 0),
    value: item,
    available: () => {
      if (item.signal.aborted) return false
      switch (c.when) {
        case 'active': if (!tab) return false; break
        case 'selection': if (!tab?.target) return false; break
        case 'draft': if (tab?.target) return false; break
        case 'ready': if (!tab?.target) return false; break
      }
      if (!item.available) return true
      try { return item.available(tab && structuredClone(tab)) === true } catch { return false }
    },
  }
}

/** The owner of the point chooses the rule. Another plugin may implement it but cannot alter its strategy. */
export function strategy(catalog: PluginCatalog | undefined, point: string) {
  for (const record of catalog?.plugins ?? []) {
    if (record.state !== 'active' || !record.enabled) continue
    const declaration = record.manifest.points?.find(item => item.id === point)
    if (declaration) return declaration.mode
  }
  return 'first'
}
