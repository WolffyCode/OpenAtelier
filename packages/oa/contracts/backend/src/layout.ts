import type { Json } from '@openatelier/contracts-plugin'

/** A tab is a view of a target. Its identity survives a change of card or position. */
export interface TabRecord {
  id: string
  kind: `oa:${string}`
  state?: Json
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

export interface OpenTabs {
  revision: number
  tabs: readonly TabRecord[]
}

type Board = { canvas: { cards: readonly { tabs: readonly TabRecord[] }[] } }

/** Hidden boards still own their tabs; undo history does not. */
export function openTabs(doc: { boards: readonly Board[] }): TabRecord[] {
  return doc.boards.flatMap(({ canvas }) => canvas.cards.flatMap(card => card.tabs))
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const layoutId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512
const optionalText = (value: unknown) => value === undefined || typeof value === 'string'

export function tabKind(kind: unknown): kind is TabRecord['kind'] {
  return layoutId(kind) && (/^oa:[a-z][a-z0-9-]*$/u.test(kind) || /^oa:user\.[a-z][a-z0-9-]{0,62}\.[A-Za-z0-9._-]+$/u.test(kind))
}

function json(value: unknown, parents = new Set<object>()): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || number(value)) return true
  if (typeof value !== 'object' || parents.has(value)) return false
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false
  parents.add(value)
  const values = Array.isArray(value) ? value : Object.values(value)
  for (const nested of values) if (!json(nested, parents)) return false
  parents.delete(value)
  return true
}

export function validTab(tab: unknown): tab is TabRecord {
  if (!object(tab) || !layoutId(tab.id) || !tabKind(tab.kind)) return false
  if (![tab.name, tab.draft, tab.provider, tab.pendingMessageId, tab.hostId, tab.projectDir].every(optionalText)) return false
  if (tab.scroll !== undefined && !number(tab.scroll)) return false
  try {
    if (tab.state !== undefined && !json(tab.state)) return false
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
  const target = tab.target
  if (target !== undefined && (!object(target)
    || !layoutId(target.agentId) || !layoutId(target.instanceId) || !layoutId(target.workspaceId))) return false
  if (tab.links === undefined) return true
  return object(tab.links) && Object.entries(tab.links).every(([scene, rule]) =>
    scene.startsWith('oa:') && object(rule) && (rule.choice === 'new'
      || (rule.choice === 'existing' && layoutId(rule.cardId)) || (rule.choice === 'pin' && layoutId(rule.group))))
}

function unique(value: unknown, ids: Set<string>) {
  if (!layoutId(value) || ids.has(value)) return false
  ids.add(value)
  return true
}

function canvasTabs(value: unknown, ids: Set<string>): boolean {
  if (!object(value) || !unique(value.id, ids) || !Array.isArray(value.cards) || !Array.isArray(value.closed)) return false
  for (const card of [...value.cards, ...value.closed]) {
    if (!object(card) || !unique(card.id, ids) || !Array.isArray(card.tabs)) return false
    if (!card.tabs.every(tab => validTab(tab) && unique(tab.id, ids))) return false
    if (!card.tabs.some(tab => tab.id === card.selected)) return false
  }
  if (value.cards.filter(card => card.maximized).length > 1) return false
  return value.focus === undefined || value.cards.some(card => card.id === value.focus)
}

export function validCanvasTabs(value: unknown): boolean {
  return canvasTabs(value, new Set())
}

/** Undo entries reserve their IDs too, but only a live board can be selected. */
export function validLayoutTabs(value: unknown): boolean {
  if (!object(value) || value.version !== 1 || typeof value.muted !== 'boolean') return false
  if (!Array.isArray(value.boards) || !Array.isArray(value.deleted)) return false
  const ids = new Set<string>()
  function board(entry: unknown) {
    return object(entry) && typeof entry.hidden === 'boolean' && canvasTabs(entry.canvas, ids)
  }
  if (!value.boards.every(board)) return false
  if (!value.boards.some(item => item.canvas.id === value.selected)) return false
  if (!value.boards.some(item => item.canvas.id === value.primary)) return false
  return value.deleted.every(item =>
    Number.isSafeInteger(item?.index) && item.index >= 0 && Number.isSafeInteger(item.time) && board(item.board))
}
