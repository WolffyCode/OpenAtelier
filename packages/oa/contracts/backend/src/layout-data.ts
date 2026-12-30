/** Shared canvas fields and the independent view kept by each window. */
import type { Json } from '@openatelier/contracts-plugin'
import { z } from './schema.ts'
import { json, layoutId, tabKind } from './layout.ts'

export const recordId = z.custom<string>(layoutId)
const mode = z.enum(['free', 'right', 'down', 'fixed'])
const zoom = z.number().min(0.1).max(2)
const point = { x: z.number(), y: z.number() }
const bounds = z.strictObject({
  left: z.number(), top: z.number(), right: z.number().optional(), bottom: z.number().optional(),
})
const extent = z.union([
  z.strictObject({ mode: z.literal('free') }),
  z.strictObject({ mode: mode.exclude(['free']), base: bounds }).refine(({ mode, base }) =>
    (mode === 'right' ? base.right === undefined : base.right !== undefined && base.right > base.left)
    && (mode === 'down' ? base.bottom === undefined : base.bottom !== undefined && base.bottom > base.top)),
])

const buttons = z.array(recordId).readonly()
const row = z.strictObject({ start: buttons, end: buttons })
const bars = z.strictObject({ top: row, left: row, right: row, bottom: row }).refine((value) => {
  const ids = Object.values(value).flatMap(edge => [...edge.start, ...edge.end])
  return new Set(ids).size === ids.length && ids.every(id => id.startsWith('oa:'))
})
const time = z.int().nonnegative()
const pinned = z.strictObject({ ...point, w: z.number().positive(), h: z.number().positive(), scale: zoom })
const target = z.strictObject({ agentId: recordId, workspaceId: recordId.optional() })
const links = z.record(z.string().startsWith('oa:'), z.discriminatedUnion('choice', [
  z.strictObject({ choice: z.literal('new') }),
  z.strictObject({ choice: z.literal('existing'), cardId: recordId }),
  z.strictObject({ choice: z.literal('pin'), group: recordId }),
]))
const state = z.custom<Record<string, Json>>((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  try { return json(value) } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
})

const root = z.strictObject({ type: z.literal('layout'), primary: recordId, defaultMode: mode.optional(), defaultBars: bars.optional() })
const canvas = z.strictObject({
  type: z.literal('canvas'), name: z.string(), order: z.number(), extent,
  color: z.enum(['purple', 'blue', 'teal', 'green', 'orange', 'rose', 'gold', 'lake', 'olive']),
  bars: bars.optional(), deletedAt: time.optional(),
})
const card = z.strictObject({
  type: z.literal('card'), canvasId: recordId,
  rect: z.strictObject({ ...point, w: z.number().min(260), h: z.number().min(180) }),
  pinned: pinned.optional(), collapsed: z.boolean().optional(), name: z.string().optional(),
  linkGroups: z.array(recordId).optional(), closedAt: time.optional(),
})
const tab = z.strictObject({
  type: z.literal('tab'), cardId: recordId, order: z.number(), kind: z.custom<`oa:${string}`>(tabKind),
  hostId: recordId.optional(), name: z.string().optional(), target: target.optional(),
  state: state.optional(), links: links.optional(),
})
function hasHost(fields: z.infer<typeof tab>) {
  return fields.kind === 'oa:grid' || fields.hostId !== undefined
}

export const fieldShapes = { layout: root.shape, canvas: canvas.shape, card: card.shape, tab: tab.shape }
export const fields = z.discriminatedUnion('type', [root, canvas, card, tab.refine(hasHost)])
const identity = { id: recordId }
export const record = z.discriminatedUnion('type', [
  root.extend(identity), canvas.extend(identity), card.extend(identity), tab.extend(identity).refine(hasHost),
])
export type LayoutRecord = z.infer<typeof record>
export type LayoutData = readonly LayoutRecord[]

// Null clears an optional field. A state value can itself be null, so key removal is explicit.
const stateChange = z.strictObject({ set: state.optional(), drop: z.array(z.string()).optional() })
  .refine(({ set, drop }) => Boolean(set || drop) && !drop?.some(key => set && Object.hasOwn(set, key)))
export const changes = z.union([
  root.omit({ type: true }).extend({ defaultMode: mode.nullable(), defaultBars: bars.nullable() }).partial(),
  canvas.omit({ type: true }).extend({ bars: bars.nullable(), deletedAt: time.nullable() }).partial(),
  card.omit({ type: true }).extend({
    pinned: pinned.nullable(), collapsed: z.boolean().nullable(), name: z.string().nullable(),
    linkGroups: z.array(recordId).nullable(), closedAt: time.nullable(),
  }).partial(),
  tab.omit({ type: true }).extend({
    hostId: recordId.nullable(), name: z.string().nullable(), target: target.nullable(),
    state: stateChange, links: links.nullable(),
  }).partial(),
]).refine(value => Object.keys(value).length > 0)

const index = z.int().nonnegative()
/**
 * The row at the top of what the reader sees, and how far its top is below the top of the view, in CSS pixels.
 * In a message `words` tells the character that begins the first line in view, by its block, and `offset` belongs to that
 * line. The place then stays with the words when the view becomes wider or narrower.
 */
export const readingPosition = z.strictObject({
  row: z.string().min(1), offset: z.number(), words: z.strictObject({ block: index, char: index }).exactOptional(),
})
export type ReadingPosition = z.infer<typeof readingPosition>

export const layoutView = z.strictObject({
  selected: recordId,
  canvases: z.record(recordId, z.strictObject({
    camera: z.strictObject({ ...point, zoom }), focus: recordId.optional(),
    hidden: z.boolean(), maximized: recordId.optional(),
  })),
  cards: z.record(recordId, z.strictObject({ selected: recordId, z: z.int() })),
  reading: z.record(recordId, readingPosition),
  /** The rows of the settings that are folded. */
  foldedSettings: z.array(z.string()).optional(),
})
export type LayoutView = z.infer<typeof layoutView>
