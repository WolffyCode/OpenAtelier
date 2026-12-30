import type { ReadingPosition, TabRecord as SharedTab } from '@openatelier/contracts-backend'
export type { LinkRule } from '@openatelier/contracts-backend'

/** A shared tab with this window's own reading position. */
export interface TabRecord extends SharedTab {
  reading?: ReadingPosition | undefined
}

/** World position at normal zoom, plus an optional fixed screen position. Stacking, the tab read and maximizing are this window's own. */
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

interface Status {
  kind: string
  rank: number
  light: 'glow' | 'lit' | 'flow' | 'quiet'
  color?: string
  line?: 'still' | 'waiting' | 'running'
  edge?: 'action' | 'info'
  /** Show a dot without text and leave the outline to the other tabs. */
  dotOnly?: boolean
  /** A failed tab wins priority but does not decorate the card itself. */
  tabOnly?: boolean
}

const error = 'var(--oa-alias-state-error-primary)'
const attention = 'var(--oa-attention)'
const running = 'var(--oa-status-running)'

/** The same status drives the tab, card outline, summary and off-screen mark. */
export const statuses: ReadonlyMap<string, Status> = new Map<string, Status>([
  ['出错', { kind: 'error', rank: 5, light: 'glow', color: error, line: 'still', edge: 'action' }],
  ['失败', { kind: 'failed', rank: 5, light: 'glow', color: error, tabOnly: true, edge: 'action' }],
  ['等你批准', { kind: 'approval', rank: 4, light: 'glow', color: attention, line: 'waiting', edge: 'action' }],
  ['要你看', { kind: 'calling', rank: 3, light: 'glow', color: attention, dotOnly: true, edge: 'action' }],
  ['回了话', { kind: 'replied', rank: 2, light: 'lit', color: 'var(--oa-unread)', line: 'still', edge: 'info' }],
  ['执行中', { kind: 'running', rank: 1, light: 'flow', color: running, line: 'running' }],
  ['插件已停用', { kind: 'plugin-disabled', rank: 0, light: 'quiet' }],
  ['打不开', { kind: 'cannot-open', rank: 0, light: 'quiet' }],
  ['不在线', { kind: 'offline', rank: 0, light: 'quiet' }],
  ['已归档', { kind: 'archived', rank: -1, light: 'quiet' }],
])

/** @returns What to write for a status. */
export const statusWord = (status: string) => statuses.get(status)?.dotOnly ? '' : status

/** Ties keep tab order. Unknown statuses do not compete. */
export function mostUrgent<T extends { status: string }>(labels: Array<T | undefined>): T | undefined {
  let selected: T | undefined
  let rank = -Infinity
  for (const tab of labels) {
    if (!tab) continue
    const value = statuses.get(tab.status)?.rank
    if (value !== undefined && value > rank) {
      selected = tab
      rank = value
    }
  }
  return selected
}
