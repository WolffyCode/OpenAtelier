/** A tab is a view of a target. Its identity survives a change of card or position. */
export interface TabRecord {
  id: string
  kind: 'oa:grid' | 'oa:chat' | `oa:user.${string}`
  name?: string
  target?: { instanceId: string; workspaceId: string; agentId: string } | undefined
  draft?: string | undefined
  provider?: string | undefined
  pendingMessageId?: string | undefined
  scroll?: number | undefined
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

/** Card chrome and off-screen notices share severity. Ties keep tab order. */
const priority = new Map([
  ['出错',4], ['失败',4], ['等你批准',3], ['回了话',2], ['执行中',1], ['正在开',1], ['打不开',0], ['不在线',0], ['已归档',-1],
])

export function mostUrgent<T extends { status: string }>(labels: Array<T | undefined>): T | undefined {
  let selected: T | undefined
  let rank = -2
  for (const tab of labels) {
    if (!tab) continue
    const value = priority.get(tab.status) ?? -2
    if (value > rank) {
      selected = tab
      rank = value
    }
  }
  return selected
}
