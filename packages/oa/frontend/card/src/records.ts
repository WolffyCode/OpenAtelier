/** A tab is a view of a target. Its identity survives a change of card or position. */
export interface TabRecord {
  id: string
  kind: 'oa:grid' | 'oa:chat'
  name?: string
  target?: { instanceId: string; workspaceId: string; agentId: string }
  draft?: string
  provider?: string
  pendingMessageId?: string
  scroll?: number
  links?: Record<string, LinkRule>
  hostId?: string
  projectDir?: string
}

/** Links belong to a source tab and are indexed by its declared opening action. */
export type LinkRule =
  | { choice: 'new' }
  | { choice: 'pin'; group: string }
  | { choice: 'existing'; cardId: string }

/** World position at normal zoom, plus an optional fixed screen position. */
export interface CardRecord {
  id: string
  x: number
  y: number
  w: number
  h: number
  z: number
  tabs: TabRecord[]
  selected: string
  pinned?: { x: number; y: number; w: number; h: number; scale: number }
  name?: string
  collapsed?: boolean
  maximized?: boolean
  linkGroups?: string[]
}

export const GRID_SIZE = { w: 480, h: 360 }
export const MIN_SIZE = { w: 260, h: 180 }

/** An explicitly opened view always has its own id, including copies of the same target. */
export function newTab(initial: Partial<TabRecord> = {}): TabRecord {
  return { kind: 'oa:grid', ...initial, id: crypto.randomUUID() }
}

/** Remove one tab and select its nearest neighbour. A last tab closes with its card. */
export function withoutTab(card: CardRecord, id: string): CardRecord | undefined {
  const index = card.tabs.findIndex(tab => tab.id === id)
  if (index === -1) return card
  const tabs = card.tabs.filter(tab => tab.id !== id)
  const neighbour = tabs[Math.min(index, tabs.length - 1)]
  if (!neighbour) return
  return { ...card, tabs, selected: card.selected === id ? neighbour.id : card.selected,
    collapsed: tabs.length > 1 && card.collapsed }
}

/** Insert tabs in source order. Reordering must never duplicate a view or its subscription. */
export function withTabs(card: CardRecord, incoming: TabRecord[], selected: string, before?: string): CardRecord {
  const ids = new Set(incoming.map(tab => tab.id))
  const tabs = card.tabs.filter(tab => !ids.has(tab.id))
  const index = tabs.findIndex(tab => tab.id === before)
  tabs.splice(index === -1 ? tabs.length : index, 0, ...incoming)
  return { ...card, tabs, selected }
}
