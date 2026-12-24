/**
 * Schemas of the `openatelier_canvas` records (0310 §3.1) and the rules that turn one ordered write into stored records,
 * shared by Host storage and the browser; the record types are in `./types`, where the Remote boundary can name them.
 * @module
 */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_CANVAS_WRITE_REFUSED } from './error-codes.ts'
import type { HostId } from '@openatelier/hosts/types'
import type {
  CanvasBarLayout, CanvasChange, CanvasDefaults, CanvasDefaultsFields, CanvasId, CanvasPatchFields, CanvasRecord,
  CanvasRevision, CardId, CardPatchFields, CardRecord, ComponentId, ComponentRecord, LinkRule, LinkRules, StoredChange,
} from './types.ts'

const canvasId = z.string().min(1).transform(brandString<CanvasId>)
const cardId = z.string().min(1).transform(brandString<CardId>)
const componentId = z.string().min(1).transform(brandString<ComponentId>)
const hostId = z.string().min(1).transform(brandString<HostId>)
const coordinate = z.number()
const extent = z.number().positive()
const canvasViewSchema = z.object({
  camera: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }).strict(),
  focusCardId: cardId.exactOptional(),
}).strict()
const boundedModeSchema = z.enum(['right', 'down', 'fixed'])
const storedExtentSchema = z.object({
  mode: boundedModeSchema,
  base: z.object({
    left: z.number().exactOptional(),
    top: z.number().exactOptional(),
    right: z.number().exactOptional(),
    bottom: z.number().exactOptional(),
  }).strict(),
}).strict()
const barIds = z.array(z.string().min(1))
const barRowSchema = z.object({ start: barIds, end: barIds }).strict()
const barLayoutSchema = z.object({ top: barRowSchema, left: barRowSchema, right: barRowSchema, bottom: barRowSchema }).strict()
  .refine(isEachButtonOnce, 'a bar button is in one place at most')
const pinnedPlaceSchema = z.object({ x: coordinate, y: coordinate, w: extent, h: extent, scale: extent }).strict()

/** Validates a stored canvas. */
export const canvasRecordSchema: z.ZodType<CanvasRecord> = z.object({
  id: canvasId,
  name: z.string(),
  color: z.string(),
  order: z.number(),
  isDefault: z.literal(true).exactOptional(),
  status: z.enum(['open', 'deleted']),
  deletedAt: z.number().exactOptional(),
  deletedIndex: z.number().int().nonnegative().exactOptional(),
  view: canvasViewSchema.exactOptional(),
  extent: storedExtentSchema.exactOptional(),
  barLayout: barLayoutSchema.exactOptional(),
  barsHidden: z.literal(true).exactOptional(),
}).strict()

/** The key of the one {@link CanvasDefaults} record. */
export const CANVAS_DEFAULTS_ID: CanvasDefaults['id'] = 'new-canvas'

/** Validates the stored defaults. */
export const canvasDefaultsSchema: z.ZodType<CanvasDefaults> = z.object({
  id: z.literal(CANVAS_DEFAULTS_ID),
  mode: boundedModeSchema.exactOptional(),
  barLayout: barLayoutSchema.exactOptional(),
}).strict()

/** Validates a stored card. */
export const cardRecordSchema: z.ZodType<CardRecord> = z.object({
  id: cardId,
  canvasId,
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  z: z.number(),
  selected: componentId.exactOptional(),
  status: z.enum(['pending', 'open', 'closed']),
  closedAt: z.number().exactOptional(),
  pinned: pinnedPlaceSchema.exactOptional(),
  linkGroups: z.array(z.string().min(1)).min(1).exactOptional(),
  tabStripCollapsed: z.literal(true).exactOptional(),
  name: z.string().min(1).exactOptional(),
}).strict()

const mergeParticipant = z.object({ id: componentId, cardId, state: z.json() }).strict()

const linkRuleSchema: z.ZodType<LinkRule> = z.discriminatedUnion('choice', [
  z.object({ choice: z.literal('new') }).strict(),
  z.object({ choice: z.literal('pin'), group: z.string().min(1) }).strict(),
  z.object({ choice: z.literal('existing'), cardId }).strict(),
])

/** Validates a stored component; `release` is required, so a record without it is invalid and set aside. */
export const componentRecordSchema: z.ZodType<ComponentRecord> = z.object({
  id: componentId,
  cardId,
  order: z.number(),
  kind: z.string().min(1),
  hostId: hostId.exactOptional(),
  projectDir: z.string().min(1).exactOptional(),
  state: z.json(),
  alias: z.string().exactOptional(),
  release: z.enum(['none', 'releasing', 'released']),
  releaseIdentity: z.string().exactOptional(),
  openedFrom: componentId.exactOptional(),
  linkRules: z.record(z.string().min(1), linkRuleSchema).exactOptional(),
}).strict()

const cardPatchFieldsSchema: z.ZodType<CardPatchFields> = z.object({
  x: coordinate.exactOptional(),
  y: coordinate.exactOptional(),
  w: extent.exactOptional(),
  h: extent.exactOptional(),
  z: z.number().exactOptional(),
  selected: componentId.nullable().exactOptional(),
  status: z.enum(['pending', 'open', 'closed']).exactOptional(),
  closedAt: z.number().nullable().exactOptional(),
  pinned: pinnedPlaceSchema.nullable().exactOptional(),
  tabStripCollapsed: z.literal(true).nullable().exactOptional(),
  name: z.string().min(1).nullable().exactOptional(),
}).strict()

const canvasPatchFieldsSchema: z.ZodType<CanvasPatchFields> = z.object({
  name: z.string().exactOptional(),
  color: z.string().exactOptional(),
  view: canvasViewSchema.exactOptional(),
  extent: storedExtentSchema.nullable().exactOptional(),
  barLayout: barLayoutSchema.nullable().exactOptional(),
  barsHidden: z.literal(true).nullable().exactOptional(),
}).strict()

const canvasDefaultsFieldsSchema: z.ZodType<CanvasDefaultsFields> = z.object({
  mode: boundedModeSchema.nullable().exactOptional(),
  barLayout: barLayoutSchema.nullable().exactOptional(),
}).strict()

/**
 * Validates one ordered write as a window sends it: what a window kept on its device to send later is read back
 * through this before it goes anywhere (the Host checks what it receives with the Remote codec and the record schemas).
 */
export const canvasChangeSchema: z.ZodType<CanvasChange> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('card'), value: cardRecordSchema }).strict(),
  z.object({ type: z.literal('card-patch'), id: cardId, fields: cardPatchFieldsSchema }).strict(),
  z.object({ type: z.literal('component'), value: componentRecordSchema }).strict(),
  z.object({ type: z.literal('component-state'), id: componentId, state: z.json() }).strict(),
  z.object({ type: z.literal('component-alias'), id: componentId, alias: z.string().nullable() }).strict(),
  z.object({ type: z.literal('component-links'), id: componentId, rules: z.record(z.string().min(1), linkRuleSchema.nullable()) }).strict(),
  z.object({ type: z.literal('close-tab'), id: componentId, keepsCard: z.boolean() }).strict(),
  z.object({ type: z.literal('close-card'), id: cardId }).strict(),
  z.object({ type: z.literal('release-card'), id: cardId }).strict(),
  z.object({ type: z.literal('move-tab'), id: componentId, sourceId: cardId, cardId, before: componentId.nullable() }).strict(),
  z.object({
    type: z.literal('merge-tab'), incoming: mergeParticipant, kept: mergeParticipant, state: z.json().exactOptional(),
  }).strict(),
  z.object({
    type: z.literal('create-canvas'), id: canvasId, name: z.string(), color: z.string(),
    extent: storedExtentSchema.exactOptional(),
  }).strict(),
  z.object({ type: z.literal('canvas-patch'), id: canvasId, fields: canvasPatchFieldsSchema }).strict(),
  z.object({ type: z.literal('move-canvas'), id: canvasId, before: canvasId.nullable() }).strict(),
  z.object({ type: z.literal('delete-canvas'), id: canvasId }).strict(),
  z.object({ type: z.literal('restore-canvas'), id: canvasId }).strict(),
  z.object({ type: z.literal('defaults-patch'), fields: canvasDefaultsFieldsSchema }).strict(),
])

/**
 * The only way to build a new component record: a new component never starts releasing.
 * @param fields - the component's placement, kind, host and state.
 * @returns the record to write.
 */
export function newComponentRecord(fields: Omit<ComponentRecord, 'release' | 'alias' | 'releaseIdentity'>): ComponentRecord {
  return { ...fields, release: 'none' }
}

/** The card fields a patch can carry, in a fixed order. */
const PATCHABLE_CARD_FIELDS = [
  'x', 'y', 'w', 'h', 'z', 'selected', 'status', 'closedAt', 'pinned', 'tabStripCollapsed', 'name',
] as const satisfies readonly (keyof CardPatchFields)[]

/**
 * Whether a card is pinned to the screen. A pinned card is not a card in the world: what is computed over world
 * rectangles (fitting all cards, where a new card goes, snapping, the minimap, stacks, off-screen hints) leaves it out.
 * @param card - the card.
 * @returns true while it is pinned.
 */
export function isPinned(card: CardRecord): boolean {
  return card.pinned !== undefined
}

/**
 * The fields this window changed on a card: what differs between the card it saw and the card it wants.
 * @param seen - the card as this window saw it.
 * @param next - the card this window wants.
 * @returns the changed fields; a removed optional field is `null`.
 */
export function cardPatchOf(seen: CardRecord, next: CardRecord): CardPatchFields {
  const fields: Record<string, unknown> = {}
  for (const key of PATCHABLE_CARD_FIELDS) {
    if (seen[key] !== next[key]) fields[key] = next[key] ?? null
  }
  return fields
}

/**
 * A card with a patch applied.
 * @param current - the card now.
 * @param fields - the changed fields; `null` removes one.
 * @returns the checked card.
 */
export function patchedCard(current: CardRecord, fields: CardPatchFields): CardRecord {
  const merged: Record<string, unknown> = { ...current }
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) Reflect.deleteProperty(merged, key)
    else merged[key] = value
  }
  return cardRecordSchema.parse(merged)
}

/**
 * A tab's link rules with some set and some taken back to its kind's.
 * @param current - the rules now.
 * @param changes - by scene, the new rule or `null`.
 * @returns the rules; undefined when none is left.
 */
export function patchedLinkRules(
  current: LinkRules | undefined,
  changes: { readonly [scene: string]: LinkRule | null },
): LinkRules | undefined {
  const merged: Record<string, LinkRule> = { ...current }
  for (const [scene, rule] of Object.entries(changes)) {
    if (rule === null) Reflect.deleteProperty(merged, scene)
    else merged[scene] = rule
  }
  return Object.keys(merged).length === 0 ? undefined : merged
}

/**
 * The open canvases in list order.
 * @param canvases - every canvas, in any order.
 * @returns the open ones, smallest order first.
 */
export function openCanvasesInOrder(canvases: Iterable<CanvasRecord>): CanvasRecord[] {
  return [...canvases].filter(canvas => canvas.status === 'open').toSorted((left, right) => left.order - right.order)
}

/** What is stored when a write's turn comes, as the settlement reads it. */
export interface StoredRecords {
  canvas(id: string): CanvasRecord | undefined
  /** Every canvas, open or deleted, in any order. */
  canvases(): readonly CanvasRecord[]
  card(id: string): CardRecord | undefined
  component(id: string): ComponentRecord | undefined
  /** Every component of a card, in any order. */
  componentsOf(cardId: string): readonly ComponentRecord[]
  /** The defaults the user set; undefined while they are what the software comes with. */
  defaults(): CanvasDefaults | undefined
}

/** The stored records with what the write settled so far laid over them, so a later change sees an earlier one. */
class SettlingRecords {
  private readonly canvasRecords = new Map<string, CanvasRecord>()
  private readonly cards = new Map<string, CardRecord | undefined>()
  private readonly components = new Map<string, ComponentRecord | undefined>()
  private settledDefaults: { readonly value: CanvasDefaults | undefined } | undefined

  constructor(private readonly stored: StoredRecords) {}

  defaults(): CanvasDefaults | undefined {
    return this.settledDefaults === undefined ? this.stored.defaults() : this.settledDefaults.value
  }

  canvas(id: string): CanvasRecord | undefined {
    return this.canvasRecords.get(id) ?? this.stored.canvas(id)
  }

  /** The open canvases in list order. */
  openCanvases(): CanvasRecord[] {
    const byId = new Map<string, CanvasRecord>(this.stored.canvases().map(canvas => [canvas.id, canvas]))
    for (const [id, canvas] of this.canvasRecords) byId.set(id, canvas)
    return openCanvasesInOrder(byId.values())
  }

  card(id: string): CardRecord | undefined {
    return this.cards.has(id) ? this.cards.get(id) : this.stored.card(id)
  }

  component(id: string): ComponentRecord | undefined {
    return this.components.has(id) ? this.components.get(id) : this.stored.component(id)
  }

  /** Only the initial placement of a tab created in this write can lose its neighbour without losing the tab. */
  createdHere(id: ComponentId): boolean {
    return this.components.has(id) && this.stored.component(id) === undefined
  }

  /** A card's components in tab strip order. */
  componentsOf(cardId: string): ComponentRecord[] {
    const byId = new Map<string, ComponentRecord>(this.stored.componentsOf(cardId).map(component => [component.id, component]))
    for (const [id, component] of this.components) {
      if (component?.cardId === cardId) byId.set(id, component)
      else byId.delete(id)
    }
    return [...byId.values()].toSorted((left, right) => left.order - right.order)
  }

  put(change: StoredChange): StoredChange {
    if (change.type === 'canvas') this.canvasRecords.set(change.value.id, change.value)
    if (change.type === 'card') this.cards.set(change.value.id, change.value)
    if (change.type === 'component') this.components.set(change.value.id, change.value)
    if (change.type === 'defaults') this.settledDefaults = { value: change.value }
    if (change.type === 'delete' && change.table === 'defaults') this.settledDefaults = { value: undefined }
    if (change.type === 'delete' && change.table === 'cards') this.cards.set(change.id, undefined)
    if (change.type === 'delete' && change.table === 'components') this.components.set(change.id, undefined)
    return change
  }
}

/**
 * The tab a card shows after one of its tabs closes: the next in the strip, else the one before.
 * @param components - the card's components in strip order, the closing one included.
 * @param closing - the tab that closes.
 * @returns the tab to show; undefined when none is left.
 */
export function selectionAfterClosing(components: readonly ComponentRecord[], closing: ComponentId): ComponentId | undefined {
  const index = components.findIndex(component => component.id === closing)
  return (components[index + 1] ?? components[index - 1])?.id
}

/**
 * Settle one ordered write against what is stored now, the one rule set the Host stores by and a window predicts its
 * own writes with (0310 §3.1). A change that no longer fits refuses the whole write, so nothing of it is stored and
 * the window that sent it falls back to what the Host has:
 * - a new card or component must be new, and a new component's card still there and not closed;
 * - a patch needs its card; on a closed card it must open it again; a `selected` must name one of the card's tabs;
 * - a new state needs its component;
 * - closing a tab needs the tab in an open card; it deletes the tab, closes the card when that was its last tab
 *   (unless the window keeps a placeholder there), and else moves `selected` off it;
 * - closing a card needs it not closed; a pending card with no tab goes, any other is kept closed with its tabs;
 * - releasing a card deletes it while it is pending with no tab and leaves it alone otherwise, never refusing;
 * - moving a tab needs the tab in an open card and an open card to go to, and a `before` that is another tab of that
 *   card. A new tab placed in its own card goes last if its neighbour has gone. A full gap renumbers the strip
 *   in this write. The card a tab leaves moves `selected` off it, and
 *   a card it leaves empty is deleted: nothing is left in it to open again (spec 4-09), and the card it went to takes
 *   its link groups;
 * - setting link rules needs the tab, and a picked card must be a card of the tab's canvas;
 * - a new canvas must be new and named, and goes after the last open canvas; renaming and recoloring need it open and
 *   keep a name, where it was left needs it there, deleted or not; moving one needs it open and a `before` that is
 *   another open canvas;
 * - deleting a canvas needs it open and not the default canvas, and remembers its place; its cards stay with it;
 * - restoring needs it deleted, and puts it back at its place, or last when fewer canvases are open now;
 * - the defaults always take a patch; with nothing left in them their record goes.
 * @param changes - the write, in order.
 * @param stored - reads what is stored.
 * @param now - the time a card closes and a canvas is deleted at.
 * @returns the changes to store, every record whole.
 * @throws {HarnessError} `OA_CANVAS_WRITE_REFUSED` when the write is refused.
 */
export function committedChanges(changes: readonly CanvasChange[], stored: StoredRecords, now: number): StoredChange[] {
  const records = new SettlingRecords(stored)
  const committed: StoredChange[] = []
  for (const change of changes) {
    const steps = change.type === 'merge-tab' ? checkedMergeSteps(change, records) : [change]
    for (const step of steps) {
      for (const settled of settledChange(step, records, now)) committed.push(records.put(settled))
    }
  }
  return committed
}

type MergeTab = Extract<CanvasChange, { type: 'merge-tab' }>
type WriteStep = Exclude<CanvasChange, MergeTab>

/** A plugin's decision only holds for the two states it saw, including earlier merges into the same tab. */
function checkedMergeSteps(change: MergeTab, records: SettlingRecords): WriteStep[] {
  const { incoming, kept, state } = change
  if (incoming.cardId === kept.cardId || incoming.id === kept.id) {
    throw new HarnessError('canvas: a merge needs tabs in two different cards', OA_CANVAS_WRITE_REFUSED)
  }
  for (const expected of [incoming, kept]) {
    const current = records.component(expected.id)
    if (current?.cardId !== expected.cardId || !deepEqualJson(current.state, expected.state)) {
      throw new HarnessError(`canvas: component ${expected.id} changed before merging`, OA_CANVAS_WRITE_REFUSED)
    }
  }
  // Moving first hands the last tab's link groups to the destination before its source disappears.
  const steps: WriteStep[] = [
    { type: 'move-tab', id: incoming.id, sourceId: incoming.cardId, cardId: kept.cardId, before: null },
    { type: 'close-tab', id: incoming.id, keepsCard: true },
  ]
  if (state !== undefined) steps.push({ type: 'component-state', id: kept.id, state })
  return steps
}

function settledChange(change: WriteStep, records: SettlingRecords, now: number): StoredChange[] {
  switch (change.type) {
    case 'card':
      if (records.card(change.value.id) !== undefined) throw new HarnessError(`canvas: card ${change.value.id} already exists`, OA_CANVAS_WRITE_REFUSED)
      return [change]
    case 'card-patch':
      return [{ type: 'card', value: settledPatch(change.id, change.fields, records) }]
    case 'component': {
      if (records.component(change.value.id) !== undefined) throw new HarnessError(`canvas: component ${change.value.id} already exists`, OA_CANVAS_WRITE_REFUSED)
      unclosedCard(change.value.cardId, records)
      return [change]
    }
    case 'component-state': {
      const component = records.component(change.id)
      if (component === undefined) throw new HarnessError(`canvas: component ${change.id} is gone`, OA_CANVAS_WRITE_REFUSED)
      return [{ type: 'component', value: { ...component, state: change.state } }]
    }
    case 'component-alias':
      return [{ type: 'component', value: settledAlias(change.id, change.alias, records) }]
    case 'component-links':
      return [{ type: 'component', value: settledLinkRules(change.id, change.rules, records) }]
    case 'close-tab':
      return settledTabClose(change.id, change.keepsCard, records, now)
    case 'close-card':
      return settledCardClose(change.id, records, now)
    case 'release-card':
      return settledCardRelease(change.id, records)
    case 'move-tab':
      return settledTabMove(change, records)
    case 'create-canvas':
      return settledCanvasCreate(change, records)
    case 'canvas-patch':
      return [{ type: 'canvas', value: settledCanvasPatch(change.id, change.fields, records) }]
    case 'move-canvas':
      return settledCanvasMove(change.id, change.before, records)
    case 'delete-canvas':
      return [{ type: 'canvas', value: settledCanvasDelete(change.id, records, now) }]
    case 'restore-canvas':
      return settledCanvasRestore(change.id, records)
    case 'defaults-patch':
      return [settledDefaultsPatch(change.fields, records)]
  }
}

function settledCanvasCreate(change: Extract<CanvasChange, { type: 'create-canvas' }>, records: SettlingRecords): StoredChange[] {
  const { id, name, color, extent } = change
  if (records.canvas(id) !== undefined) throw new HarnessError(`canvas: canvas ${id} already exists`, OA_CANVAS_WRITE_REFUSED)
  const open = records.openCanvases()
  const place = placeAmong(open, open.length)
  const canvas = canvasRecordSchema.parse({
    id, name: checkedCanvasName(id, name), color, order: place.order, status: 'open',
    ...extent === undefined ? {} : { extent },
  })
  return placedCanvas(canvas, place)
}

function settledCanvasPatch(id: CanvasId, fields: CanvasPatchFields, records: SettlingRecords): CanvasRecord {
  // Where a window left a canvas is kept while it is deleted too, so restoring it brings back its camera and focus.
  const isViewOnly = Object.keys(fields).every(field => field === 'view')
  const current = isViewOnly ? records.canvas(id) : openCanvas(id, records)
  if (current === undefined) throw new HarnessError(`canvas: canvas ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  const name = fields.name === undefined ? current.name : checkedCanvasName(id, fields.name)
  // A field patched to null goes: back to the unlimited canvas, the default bars, the bars shown.
  const patched = Object.entries({ ...current, ...fields, name }).filter(([, value]) => value !== null)
  return canvasRecordSchema.parse(Object.fromEntries(patched))
}

function settledDefaultsPatch(fields: CanvasDefaultsFields, records: SettlingRecords): StoredChange {
  const patched = Object.entries({ ...records.defaults(), ...fields, id: CANVAS_DEFAULTS_ID }).filter(([, value]) => value !== null)
  const value = canvasDefaultsSchema.parse(Object.fromEntries(patched))
  const isAsShipped = value.mode === undefined && value.barLayout === undefined
  return isAsShipped ? { type: 'delete', table: 'defaults', id: CANVAS_DEFAULTS_ID } : { type: 'defaults', value }
}

/** @returns whether no bar button id is in two places of a layout. */
function isEachButtonOnce(layout: CanvasBarLayout): boolean {
  const ids = Object.values(layout).flatMap(row => [...row.start, ...row.end])
  return new Set(ids).size === ids.length
}

function settledCanvasMove(id: CanvasId, before: CanvasId | null, records: SettlingRecords): StoredChange[] {
  const current = openCanvas(id, records)
  const others = records.openCanvases().filter(canvas => canvas.id !== id)
  const beforeIndex = before === null ? others.length : others.findIndex(canvas => canvas.id === before)
  if (beforeIndex < 0) throw new HarnessError(`canvas: no other open canvas ${String(before)}`, OA_CANVAS_WRITE_REFUSED)
  return placedCanvas(current, placeAmong(others, beforeIndex))
}

function settledCanvasDelete(id: CanvasId, records: SettlingRecords, now: number): CanvasRecord {
  const current = openCanvas(id, records)
  if (current.isDefault === true) throw new HarnessError(`canvas: canvas ${id} is the default canvas`, OA_CANVAS_WRITE_REFUSED)
  const deletedIndex = records.openCanvases().findIndex(canvas => canvas.id === id)
  return { ...current, status: 'deleted', deletedAt: now, deletedIndex }
}

function settledCanvasRestore(id: CanvasId, records: SettlingRecords): StoredChange[] {
  const current = records.canvas(id)
  if (current?.status !== 'deleted') throw new HarnessError(`canvas: canvas ${id} is ${current?.status ?? 'gone'}`, OA_CANVAS_WRITE_REFUSED)
  const open = records.openCanvases()
  // Its place is gone when fewer canvases are open now than came before it: then it goes last.
  const index = Math.min(current.deletedIndex ?? open.length, open.length)
  const { deletedAt: _deletedAt, deletedIndex: _deletedIndex, ...kept } = current
  return placedCanvas({ ...kept, status: 'open' }, placeAmong(open, index))
}

function placedCanvas(canvas: CanvasRecord, place: OrderPlace<CanvasRecord>): StoredChange[] {
  const changes: StoredChange[] = place.renumbered.map(value => ({ type: 'canvas', value }))
  changes.push({ type: 'canvas', value: { ...canvas, order: place.order } })
  return changes
}

function openCanvas(id: CanvasId, records: SettlingRecords): CanvasRecord {
  const canvas = records.canvas(id)
  if (canvas?.status !== 'open') throw new HarnessError(`canvas: canvas ${id} is ${canvas?.status ?? 'gone'}`, OA_CANVAS_WRITE_REFUSED)
  return canvas
}

// A canvas always has a name to show in the canvas button; a name the same as another's is allowed (S13 §5).
function checkedCanvasName(id: CanvasId, name: string): string {
  if (name.trim() === '') throw new HarnessError(`canvas: canvas ${id} needs a name`, OA_CANVAS_WRITE_REFUSED)
  return name
}

function settledPatch(id: CardId, fields: CardPatchFields, records: SettlingRecords): CardRecord {
  const current = records.card(id)
  if (current === undefined) throw new HarnessError(`canvas: card ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  if (fields.status !== undefined && fields.status !== 'open') throw new HarnessError(`canvas: card ${id} closes only by close-card`, OA_CANVAS_WRITE_REFUSED)
  const isReopening = fields.status === 'open'
  if (current.status === 'closed' && !isReopening) throw new HarnessError(`canvas: card ${id} is closed`, OA_CANVAS_WRITE_REFUSED)
  const isForeignSelection = typeof fields.selected === 'string' && records.component(fields.selected)?.cardId !== id
  if (isForeignSelection) throw new HarnessError(`canvas: card ${id} has no tab ${String(fields.selected)}`, OA_CANVAS_WRITE_REFUSED)
  return patchedCard(current, fields)
}

function settledLinkRules(
  id: ComponentId,
  changes: { readonly [scene: string]: LinkRule | null },
  records: SettlingRecords,
): ComponentRecord {
  const component = records.component(id)
  if (component === undefined) throw new HarnessError(`canvas: component ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  const canvasId = records.card(component.cardId)?.canvasId
  // Linkage stays inside one canvas (owner 2026-12-17): a tab picks only a card of its own canvas.
  for (const rule of Object.values(changes)) {
    const isPickedElsewhere = rule?.choice === 'existing' && records.card(rule.cardId)?.canvasId !== canvasId
    if (isPickedElsewhere) throw new HarnessError(`canvas: component ${id} cannot open into ${rule.cardId}, not a card of its canvas`, OA_CANVAS_WRITE_REFUSED)
  }
  const { linkRules: _linkRules, ...rest } = component
  const linkRules = patchedLinkRules(component.linkRules, changes)
  return componentRecordSchema.parse(linkRules === undefined ? rest : { ...rest, linkRules })
}

function unclosedCard(id: CardId, records: SettlingRecords): CardRecord {
  const card = records.card(id)
  if (card === undefined) throw new HarnessError(`canvas: card ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  if (card.status === 'closed') throw new HarnessError(`canvas: card ${id} is closed`, OA_CANVAS_WRITE_REFUSED)
  return card
}

/** The longest name a tab takes (卡片实现规格 4.2: 最多 60 字). */
export const TAB_NAME_MAX_LENGTH = 60

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * A tab name cut to its first 60 characters, a character as the user sees one (an emoji with its modifiers is one).
 * @param name - the name typed.
 * @returns the name, cut.
 */
export function tabNameWithin(name: string): string {
  return [...characters.segment(name)].slice(0, TAB_NAME_MAX_LENGTH).map(part => part.segment).join('')
}

function settledAlias(id: ComponentId, alias: string | null, records: SettlingRecords): ComponentRecord {
  const component = records.component(id)
  if (component === undefined) throw new HarnessError(`canvas: component ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  if (alias === null) {
    const { alias: _alias, ...named } = component
    return named
  }
  const isNameless = alias.trim() === ''
  if (isNameless || tabNameWithin(alias) !== alias) throw new HarnessError(`canvas: tab name of ${id} is empty or too long`, OA_CANVAS_WRITE_REFUSED)
  return { ...component, alias }
}

function settledTabClose(id: ComponentId, keepsCard: boolean, records: SettlingRecords, now: number): StoredChange[] {
  const component = records.component(id)
  if (component === undefined) throw new HarnessError(`canvas: component ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  const card = records.card(component.cardId)
  // A closed card keeps its tabs for identity matching (0310 §6.2); a pending card's tab is still being placed.
  if (card?.status !== 'open') throw new HarnessError(`canvas: card ${component.cardId} is ${card?.status ?? 'gone'}`, OA_CANVAS_WRITE_REFUSED)
  const tabs = records.componentsOf(card.id)
  // Closing a card's last tab closes the card, the one way a card closes (卡片实现规格 8.1): the tab stays in it, so
  // reopening brings the card back with its tab and content, whichever window or caller asked for the tab.
  const isLastTab = tabs.length === 1 && !keepsCard
  if (isLastTab) return settledCardClose(card.id, records, now)
  const deleted: StoredChange = { type: 'delete', table: 'components', id }
  if (card.selected !== id) return [deleted]
  const next = selectionAfterClosing(tabs, id) ?? null
  return [deleted, { type: 'card', value: patchedCard(card, { selected: next }) }]
}

/**
 * A card merged away leaves no card for its link groups: the card its last tab went into takes them, so what those
 * groups open keeps going where the user put it.
 */
function linkGroupsHandedOver(source: CardRecord, target: CardRecord): StoredChange[] {
  if (source.linkGroups === undefined) return []
  const linkGroups = [...new Set([...target.linkGroups ?? [], ...source.linkGroups])]
  return [{ type: 'card', value: { ...target, linkGroups } }]
}

function settledTabMove(change: Extract<CanvasChange, { type: 'move-tab' }>, records: SettlingRecords): StoredChange[] {
  const { id, sourceId, cardId, before } = change
  const component = records.component(id)
  if (component === undefined) throw new HarnessError(`canvas: component ${id} is gone`, OA_CANVAS_WRITE_REFUSED)
  if (component.cardId !== sourceId) throw new HarnessError(`canvas: component ${id} changed cards`, OA_CANVAS_WRITE_REFUSED)
  const source = openCard(sourceId, records)
  const target = openCard(cardId, records)
  const neighbours = records.componentsOf(target.id).filter(tab => tab.id !== id)
  const index = before === null ? neighbours.length : neighbours.findIndex(tab => tab.id === before)
  if (index < 0) {
    const isInitialPlacement = sourceId === cardId && before !== id && records.createdHere(id)
    if (!isInitialPlacement) throw new HarnessError(`canvas: card ${target.id} has no other tab ${String(before)}`, OA_CANVAS_WRITE_REFUSED)
  }
  const place = placeAmong(neighbours, index < 0 ? neighbours.length : index)
  const moved: StoredChange[] = place.renumbered.map(value => ({ type: 'component', value }))
  moved.push({ type: 'component', value: { ...component, cardId: target.id, order: place.order } })
  if (source.id === target.id) return moved
  const left = records.componentsOf(source.id)
  if (left.length === 1) return [...moved, ...linkGroupsHandedOver(source, target), { type: 'delete', table: 'cards', id: source.id }]
  if (source.selected !== id) return moved
  const next = selectionAfterClosing(left, id) ?? null
  return [...moved, { type: 'card', value: patchedCard(source, { selected: next }) }]
}

/** Allow twenty halvings of a unit gap before numbering the list again. */
const MIN_ORDER_GAP = 2 ** -20

interface OrderPlace<T> {
  readonly order: number
  readonly renumbered: readonly T[]
}

/**
 * @param list - the ordered tabs or canvases without the item being placed.
 * @param index - the insertion point, or the length to append.
 * @returns the new order and any neighbours that must be written in the same batch.
 */
export function placeAmong<T extends { readonly order: number }>(list: readonly T[], index: number): OrderPlace<T> {
  const previous = list[index - 1]
  const next = list[index]
  const order = insertionOrder(previous?.order, next?.order)
  const clearsLeft = previous === undefined || order - previous.order >= MIN_ORDER_GAP
  const clearsRight = next === undefined || next.order - order >= MIN_ORDER_GAP
  if (clearsLeft && clearsRight) return { order, renumbered: [] }
  const renumbered = list.flatMap((item, at) => {
    const position = at < index ? at : at + 1
    return item.order === position ? [] : [{ ...item, order: position }]
  })
  return { order: index, renumbered }
}

function insertionOrder(previous: number | undefined, next: number | undefined): number {
  if (previous === undefined) return next === undefined ? 0 : next - 1
  if (next === undefined) return previous + 1
  return previous / 2 + next / 2
}

function openCard(id: CardId, records: SettlingRecords): CardRecord {
  const card = records.card(id)
  if (card?.status !== 'open') throw new HarnessError(`canvas: card ${id} is ${card?.status ?? 'gone'}`, OA_CANVAS_WRITE_REFUSED)
  return card
}

function settledCardRelease(id: CardId, records: SettlingRecords): StoredChange[] {
  // Whether the window's last write landed is unknown to it; what is stored decides, so an opened card stays.
  const isUnopened = records.card(id)?.status === 'pending' && records.componentsOf(id).length === 0
  return isUnopened ? [{ type: 'delete', table: 'cards', id }] : []
}

function settledCardClose(id: CardId, records: SettlingRecords, now: number): StoredChange[] {
  const card = unclosedCard(id, records)
  // A card still waiting for its first tab was never open: it goes rather than being kept closed.
  const isUnopened = card.status === 'pending' && records.componentsOf(id).length === 0
  if (isUnopened) return [{ type: 'delete', table: 'cards', id }]
  return [{ type: 'card', value: patchedCard(card, { status: 'closed', closedAt: now }) }]
}

/**
 * Whether a baseline or a commit already holds a write the Host acknowledged: it came later in the same Host run, or
 * the write's run is one this window already saw a later run replace, and a later run read every durable write back.
 * A write acknowledged by a run whose baseline has not reached this window yet is newer than anything it shows.
 * @param write - the revision the Host acknowledged the write with.
 * @param seen - the revision of the newest baseline or commit this window applied.
 * @param isEndedRun - whether this window saw a baseline of a later run after one of this epoch.
 * @returns true when the write needs no more showing on top of what the Host sent.
 */
export function isCoveredBy(write: CanvasRevision, seen: CanvasRevision, isEndedRun: (epoch: string) => boolean): boolean {
  if (write.epoch === seen.epoch) return write.seq <= seen.seq
  return isEndedRun(write.epoch)
}
