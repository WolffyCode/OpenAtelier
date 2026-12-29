import { PROJECT_COLOR_NAMES } from '@openatelier/frontend-ui-base'
import { MIN_SIZE, type CardRecord, type TabRecord } from '@openatelier/frontend-card'
import type { CanvasRecord } from './types.ts'

/** A fresh canvas has no placeholder card. */
export function createCanvas(name: string, color = 'blue', id: string = crypto.randomUUID()): CanvasRecord {
  return { id, name, color, mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, cards: [], closed: [] }
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512
const optionalText = (value: unknown) => value === undefined || typeof value === 'string'
const zoom = (value: unknown) => number(value) && value >= 0.1 && value <= 2

function validKind(kind: unknown) {
  return id(kind) && (/^oa:[a-z][a-z0-9-]*$/u.test(kind) || /^oa:user\.[a-z][a-z0-9-]{0,62}\.[A-Za-z0-9._-]+$/u.test(kind))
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
  if (!object(tab) || !id(tab.id) || !validKind(tab.kind)) return false
  if (![tab.name, tab.draft, tab.provider, tab.pendingMessageId, tab.hostId, tab.projectDir].every(optionalText)) return false
  if (tab.scroll !== undefined && !number(tab.scroll)) return false
  if (tab.state !== undefined && !json(tab.state)) return false
  const target = tab.target
  if (target !== undefined && (!object(target)
    || !id(target.agentId) || !id(target.instanceId) || !id(target.workspaceId))) return false
  if (tab.links === undefined) return true
  return object(tab.links) && Object.entries(tab.links).every(([scene, rule]) =>
    scene.startsWith('oa:') && object(rule) && (rule.choice === 'new'
      || (rule.choice === 'existing' && id(rule.cardId)) || (rule.choice === 'pin' && id(rule.group))))
}

function validCard(card: unknown): card is CardRecord {
  if (!object(card) || !id(card.id) || !number(card.x) || !number(card.y) || !number(card.w) || !number(card.h)
    || card.w < MIN_SIZE.w || card.h < MIN_SIZE.h || !Number.isSafeInteger(card.z) || !optionalText(card.name)) return false
  if (![card.collapsed, card.maximized].every(value => value === undefined || typeof value === 'boolean')) return false
  const pin = card.pinned
  if (pin !== undefined && (!object(pin) || !number(pin.x) || !number(pin.y) || !number(pin.w) || !number(pin.h)
    || pin.w <= 0 || pin.h <= 0 || !zoom(pin.scale))) return false
  if (card.linkGroups !== undefined && (!Array.isArray(card.linkGroups) || !card.linkGroups.every(id))) return false
  return Array.isArray(card.tabs) && card.tabs.every(validTab) && card.tabs.some(tab => tab.id === card.selected)
}

/** Check durable data before any component can open, including cards a user could undo. */
export function isCanvas(value: unknown): value is CanvasRecord {
  if (!object(value) || !id(value.id) || typeof value.name !== 'string'
    || !PROJECT_COLOR_NAMES.some(color => value.color === color)) return false
  if (!['free', 'right', 'down', 'fixed'].some(mode => mode === value.mode)) return false
  if (!object(value.camera) || !number(value.camera.x) || !number(value.camera.y) || !zoom(value.camera.zoom)) return false
  if (value.extent !== undefined) {
    const ext = value.extent
    if (!object(ext) || ext.mode !== value.mode || ext.mode === 'free' || !object(ext.base)) return false
    const { left, top, right, bottom } = ext.base
    if (!number(left) || !number(top) || (ext.mode === 'right' ? right !== undefined : !number(right) || right <= left)
      || (ext.mode === 'down' ? bottom !== undefined : !number(bottom) || bottom <= top)) return false
  }
  if (!Array.isArray(value.cards) || !Array.isArray(value.closed)) return false
  const ids = new Set<string>()
  for (const card of [...value.cards, ...value.closed]) {
    if (!validCard(card) || ids.has(card.id)) return false
    ids.add(card.id)
    for (const tab of card.tabs) {
      if (ids.has(tab.id)) return false
      ids.add(tab.id)
    }
  }
  if (value.cards.filter(card => card.maximized).length > 1) return false
  return value.focus === undefined || value.cards.some(card => card.id === value.focus)
}
