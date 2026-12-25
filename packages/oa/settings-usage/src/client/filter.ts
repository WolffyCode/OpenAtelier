/**
 * What the user picked to look at. The bar over the page and the rows of its tables change the same lists: any of one kind
 * will do, and every kind has to fit.
 * @module
 */
import { providerOf, type UsageFilter, type UsageReport } from '../types.ts'

/** A kind of thing to filter by. */
export type FilterKind = keyof UsageFilter
/** A kind that stands in the bar all the time, each narrowing the ones after it. */
export type ListedKind = 'clis' | 'providers' | 'models'
/** The kinds that stand in the bar all the time. */
export const LISTED_KINDS: readonly ListedKind[] = ['clis', 'providers', 'models']
/** The kinds in the order they stand in the bar. */
export const FILTER_KINDS: readonly FilterKind[] = [...LISTED_KINDS, 'conversations', 'projects']

/** Everything is looked at. */
export const NO_FILTER: UsageFilter = { clis: [], providers: [], models: [], conversations: [], projects: [] }

type Tree = UsageReport['tree']

/** @param filter - what is picked. @returns whether that is anything. */
export function isFiltered(filter: UsageFilter): boolean {
  return FILTER_KINDS.some(kind => filter[kind].length > 0)
}

/** What there is of a kind under what is picked before it. */
function keysUnder(kind: ListedKind, { clis, providers }: UsageFilter, tree: Tree): Set<string> {
  const keys = new Set<string>()
  for (const [provider, models] of Object.entries(tree)) {
    const { cli } = providerOf(provider)
    if (kind === 'clis') {
      keys.add(cli)
      continue
    }
    if (clis.length > 0 && !clis.includes(cli)) continue
    if (kind === 'providers') keys.add(provider)
    else if (providers.length === 0 || providers.includes(provider)) models.forEach(model => keys.add(model))
  }
  return keys
}

/**
 * Pick other things of one kind. Everything of a kind is the same as nothing, and what is no longer under the CLIs and
 * providers picked goes, so nothing stays picked that cannot be seen.
 * @param filter - what was picked.
 * @param kind - the kind.
 * @param keys - what is picked of it now.
 * @param tree - the providers there are, with their models.
 * @returns what is picked.
 */
export function withPicked(filter: UsageFilter, kind: FilterKind, keys: readonly string[], tree: Tree): UsageFilter {
  const picked = { ...filter, [kind]: keys }
  if (kind === 'conversations' || kind === 'projects') return picked
  const isAll = keys.length > 1 && [...keysUnder(kind, picked, tree)].every(key => keys.includes(key))
  const next = isAll ? { ...picked, [kind]: [] } : picked
  if (kind === 'models') return next
  const underClis = keysUnder('providers', next, tree)
  const providers = next.providers.filter(provider => underClis.has(provider))
  const underProviders = keysUnder('models', { ...next, providers }, tree)
  return { ...next, providers, models: next.models.filter(model => underProviders.has(model)) }
}
