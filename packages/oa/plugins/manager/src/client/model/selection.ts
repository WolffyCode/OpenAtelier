// Adapted from OpenAtelier 2.0 plugin-market selection (MIT, see NOTICE).
import type { PluginRecord } from '@openatelier/contracts-plugin'

export const INSTALLED_PARTS = ['all', 'user', 'system'] as const
const categories = ['cards', 'chat', 'languages', 'files', 'themes'] as const
export const MARKET_PARTS = ['all', ...categories, 'system'] as const
export const MARKET_ORDERS = ['recommended', 'recent', 'name'] as const
export type InstalledPart = typeof INSTALLED_PARTS[number]
export type MarketPart = typeof MARKET_PARTS[number]
export type MarketOrder = typeof MARKET_ORDERS[number]

/** Only the host can put a plugin in the official group. Unknown categories appear under All. */
export function category({ kind, manifest }: PluginRecord) {
  if (kind === 'official') return 'system'
  return categories.find(part => part === manifest.category)
}

export function description({ manifest }: PluginRecord) {
  if (manifest.description) return manifest.description
  const labels = manifest.contributes.flatMap(item => item.label ? [item.label] : [])
  const abilities = [...new Set([...labels, ...manifest.apis.map(item => item.summary)])]
  return abilities.join('、') || manifest.id
}

function matching(plugins: readonly PluginRecord[], query: string) {
  const words = query.trim().normalize('NFKC').toLowerCase().split(/\s+/u)
  if (!words[0]) return plugins
  return plugins.filter((plugin) => {
    const { name, author, id } = plugin.manifest
    const text = [name, description(plugin), author, id].join(' ').normalize('NFKC').toLowerCase()
    return words.every(word => text.includes(word))
  })
}

/** Preserve the order in which the host supplies each group. */
export function installedRows(installed: readonly PluginRecord[], part: InstalledPart, query: string) {
  const rows = matching(installed, query)
  return {
    user: part === 'system' ? [] : rows.filter(item => item.kind === 'user'),
    system: part === 'user' ? [] : rows.filter(item => item.kind === 'official'),
  }
}

function published(item: PluginRecord) {
  return item.publishedAt ? Date.parse(item.publishedAt) : Number.MIN_SAFE_INTEGER
}

export function marketRows(plugins: readonly PluginRecord[], part: MarketPart, order: MarketOrder, query: string) {
  const rows = matching(plugins, query).filter(plugin => part === 'all' || category(plugin) === part)
  switch (order) {
    case 'recommended': return rows
    case 'recent': return rows.sort((left, right) => published(right) - published(left))
    case 'name': return rows.sort((left, right) => left.manifest.name.localeCompare(right.manifest.name))
  }
}
