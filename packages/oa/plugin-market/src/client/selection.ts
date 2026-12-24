/** Which plugins a page lists and in what order. @module */
import type { PluginCategory, PluginJob } from '../types.ts'
import type { ShownPlugin } from './shown-plugin.ts'

/** The parts of the installed plugins. */
export const INSTALLED_PARTS = ['all', 'user', 'system'] as const
/** One of {@link INSTALLED_PARTS}. */
export type InstalledPart = typeof INSTALLED_PARTS[number]
/** The parts of the market. */
export const MARKET_PARTS = ['all', 'cards', 'chat', 'languages', 'files', 'themes', 'system'] as const satisfies readonly ('all' | 'system' | PluginCategory)[]
/** One of {@link MARKET_PARTS}. */
export type MarketPart = typeof MARKET_PARTS[number]
/** The orders of the market. */
export const MARKET_ORDERS = ['recommended', 'recent', 'name'] as const
/** One of {@link MARKET_ORDERS}. */
export type MarketOrder = typeof MARKET_ORDERS[number]

function matches({ title, about, author = '' }: ShownPlugin, query: string): boolean {
  const typed = query.trim().toLowerCase()
  return typed === '' || [title, about, author].some(text => text.toLowerCase().includes(typed))
}

/**
 * Whether something went wrong with a plugin.
 * @param plugin - the plugin.
 * @param job - what is going on with it.
 * @returns whether it did.
 */
export function isInTrouble({ installed }: ShownPlugin, job: PluginJob | undefined): boolean {
  const kind = installed?.problem?.kind
  return job?.phase === 'failed' || kind === 'broken' || kind === 'incompatible'
}

/** Those that need the user first, then those with a newer version, then the others as they came. */
function urgency(plugin: ShownPlugin, job: PluginJob | undefined): number {
  if (job !== undefined || isInTrouble(plugin, job)) return 0
  return plugin.installed?.update === undefined ? 2 : 1
}

/**
 * The installed plugins to list.
 * @param plugins - the user's.
 * @param systems - those that come with the application.
 * @param jobs - what is going on, by plugin.
 * @param part - which part is asked for.
 * @param query - what is typed.
 * @returns the user's and the system's.
 */
export function installedRows(
  plugins: readonly ShownPlugin[], systems: readonly ShownPlugin[], jobs: ReadonlyMap<string, PluginJob>,
  part: InstalledPart, query: string,
): { readonly user: readonly ShownPlugin[]; readonly system: readonly ShownPlugin[] } {
  const urgencyOf = (plugin: ShownPlugin): number => urgency(plugin, jobs.get(plugin.id))
  const installedAtOf = ({ installed }: ShownPlugin): number => installed?.installedAt ?? 0
  const user = plugins.filter(plugin => plugin.installed !== undefined && matches(plugin, query))
    .toSorted((left, right) => urgencyOf(left) - urgencyOf(right) || installedAtOf(left) - installedAtOf(right))
  return { user: part === 'system' ? [] : user, system: part === 'user' ? [] : systems.filter(plugin => matches(plugin, query)) }
}

/**
 * The plugins of the market to list.
 * @param plugins - the user's and those on offer, in the order of the lists.
 * @param systems - those that come with the application, which go last.
 * @param part - which part is asked for.
 * @param order - their order.
 * @param query - what is typed.
 * @returns the plugins.
 */
export function marketRows(
  plugins: readonly ShownPlugin[], systems: readonly ShownPlugin[], part: MarketPart, order: MarketOrder, query: string,
): readonly ShownPlugin[] {
  const rows = [...plugins, ...systems].filter(plugin => (part === 'all' || plugin.category === part) && matches(plugin, query))
  switch (order) {
    case 'recommended': return rows
    case 'recent': return rows.toSorted((left, right) => (right.publishedAt ?? '').localeCompare(left.publishedAt ?? ''))
    case 'name': return rows.toSorted((left, right) => left.title.localeCompare(right.title))
  }
}
