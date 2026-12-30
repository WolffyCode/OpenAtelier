import type { Json } from '@openatelier/contracts-plugin'

/** A tab is a view of a target. Its identity survives a change of card or position. */
export interface TabRecord {
  id: string
  kind: `oa:${string}`
  /** The host the tab works on. Only an empty tab has none. */
  hostId?: string
  state?: Record<string, Json>
  name?: string
  target?: { workspaceId?: string; agentId: string } | undefined
  links?: Record<string, LinkRule>
}

/** Links belong to a source tab and are indexed by its declared opening action. */
export type LinkRule =
  | { choice: 'new' }
  | { choice: 'pin'; group: string }
  | { choice: 'existing'; cardId: string }

export interface OpenTabs<Tab> {
  revision: number
  tabs: readonly Tab[]
}

const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const layoutId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512

export function tabKind(kind: unknown): kind is TabRecord['kind'] {
  return layoutId(kind) && (/^oa:[a-z][a-z0-9-]*$/u.test(kind) || /^oa:user\.[a-z][a-z0-9-]{0,62}\.[A-Za-z0-9._-]+$/u.test(kind))
}

export function json(value: unknown, parents = new Set<object>()): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || number(value)) return true
  if (typeof value !== 'object' || parents.has(value)) return false
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false
  parents.add(value)
  const values = Array.isArray(value) ? value : Object.values(value)
  for (const nested of values) if (!json(nested, parents)) return false
  parents.delete(value)
  return true
}

export type { LayoutData, LayoutRecord, LayoutView, ReadingPosition } from './layout-data.ts'
