import { layoutId, validCanvasTabs } from '@openatelier/contracts-backend'
import { PROJECT_COLOR_NAMES } from '@openatelier/frontend-ui-base'
import { MIN_SIZE, type CardRecord } from '@openatelier/frontend-card'
import type { CanvasRecord } from './types.ts'

/** A fresh canvas has no placeholder card. */
export function createCanvas(name: string, color = 'blue', id: string = crypto.randomUUID()): CanvasRecord {
  return { id, name, color, mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, cards: [], closed: [] }
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const optionalText = (value: unknown) => value === undefined || typeof value === 'string'
const zoom = (value: unknown) => number(value) && value >= 0.1 && value <= 2

function validCardAppearance(card: CardRecord) {
  if (!number(card.x) || !number(card.y) || !number(card.w) || !number(card.h)
    || card.w < MIN_SIZE.w || card.h < MIN_SIZE.h || !Number.isSafeInteger(card.z) || !optionalText(card.name)) return false
  if (![card.collapsed, card.maximized].every(value => value === undefined || typeof value === 'boolean')) return false
  const pin = card.pinned
  if (pin !== undefined && (!object(pin) || !number(pin.x) || !number(pin.y) || !number(pin.w) || !number(pin.h)
    || pin.w <= 0 || pin.h <= 0 || !zoom(pin.scale))) return false
  return card.linkGroups === undefined || (Array.isArray(card.linkGroups) && card.linkGroups.every(layoutId))
}

/** The shell has already checked identities across every board and undo entry. */
export function validCanvasAppearance(value: CanvasRecord): boolean {
  if (typeof value.name !== 'string'
    || !PROJECT_COLOR_NAMES.some(color => value.color === color)) return false
  if (!['free', 'right', 'down', 'fixed'].some(mode => mode === value.mode)) return false
  if (!object(value.camera) || !number(value.camera.x) || !number(value.camera.y) || !zoom(value.camera.zoom)) return false
  if (value.extent !== undefined) {
    const ext = value.extent
    if (!object(ext) || value.mode === 'free' || ext.mode !== value.mode || !object(ext.base)) return false
    const { left, top, right, bottom } = ext.base
    if (!number(left) || !number(top) || (ext.mode === 'right' ? right !== undefined : !number(right) || right <= left)
      || (ext.mode === 'down' ? bottom !== undefined : !number(bottom) || bottom <= top)) return false
  }
  return value.cards.every(validCardAppearance) && value.closed.every(validCardAppearance)
}

export function isCanvas(value: unknown): value is CanvasRecord {
  return validCanvasTabs(value) && validCanvasAppearance(value as CanvasRecord)
}
