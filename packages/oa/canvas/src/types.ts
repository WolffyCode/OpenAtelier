/**
 * Canvas record ids and records shared by the Host (storage) and browser programs; types only. Every record field later
 * phases need is here from v1, so 1b and later do not bump the domain version and clear the owner's canvas.
 * @module @openatelier/canvas/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { HostId } from '@openatelier/hosts/types'

/** The id of one canvas. */
export type CanvasId = Branded<'openatelier.canvasId'>
/** The id of one card on a canvas. */
export type CardId = Branded<'openatelier.cardId'>
/** The id of one component (tab) in a card. */
export type ComponentId = Branded<'openatelier.componentId'>

/** A stored canvas. */
export interface CanvasRecord {
  readonly id: CanvasId
  readonly name: string
  readonly color: string
  readonly order: number
  readonly status: 'open' | 'deleting'
  readonly deletingSince?: number
}

/** A stored card: world rectangle, stacking order, selected tab and lifecycle. */
export interface CardRecord {
  readonly id: CardId
  readonly canvasId: CanvasId
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly z: number
  readonly selected?: ComponentId
  readonly status: 'pending' | 'open' | 'closed'
  readonly closedAt?: number
}

/** A stored component, one tab of a card. Only the layout fields are checked here; the kind's own schema checks `state`. */
export interface ComponentRecord {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly order: number
  readonly kind: string
  readonly hostId?: HostId
  readonly state: JsonValue
  readonly alias?: string
  readonly release: 'none' | 'releasing' | 'released'
  readonly releaseIdentity?: string
}

/** The table names of the domain. */
export type CanvasTable = 'canvases' | 'cards' | 'components'

/** Every record of the domain at one moment. */
export interface CanvasSnapshot {
  readonly canvases: readonly CanvasRecord[]
  readonly cards: readonly CardRecord[]
  readonly components: readonly ComponentRecord[]
}

/**
 * The card fields a window changes on a card that already exists. Only what this window changed is sent, so two windows
 * changing different fields of one card never overwrite each other; `null` removes an optional field.
 */
export interface CardPatchFields {
  readonly x?: number
  readonly y?: number
  readonly w?: number
  readonly h?: number
  readonly z?: number
  readonly selected?: ComponentId | null
  readonly status?: CardRecord['status']
  readonly closedAt?: number | null
}

/**
 * One change: a whole record put into its table, the changed fields of an existing card, or a record deleted by id.
 * The browser sends a list of them as one ordered write; the follow stream sends each committed record back whole.
 */
export type CanvasChange =
  | { readonly type: 'canvas'; readonly value: CanvasRecord }
  | { readonly type: 'card'; readonly value: CardRecord }
  | { readonly type: 'card-patch'; readonly id: CardId; readonly fields: CardPatchFields }
  | { readonly type: 'component'; readonly value: ComponentRecord }
  | { readonly type: 'delete'; readonly table: CanvasTable; readonly id: string }

/** A change as storage takes it: every card whole, after the Host applied any patch. */
export type StoredChange = Exclude<CanvasChange, { readonly type: 'card-patch' }>

/**
 * A place in one Host run's commit order: `epoch` names the run, `seq` counts its commits. It is not stored; a window
 * uses it to tell which of its own writes a baseline or a later commit already holds.
 */
export interface CanvasRevision {
  readonly epoch: string
  readonly seq: number
}

/** Frames of the follow stream: the whole snapshot first, then each committed change, each with its revision. */
export type CanvasFollowFrame =
  | { readonly type: 'baseline'; readonly value: CanvasSnapshot; readonly revision: CanvasRevision }
  | { readonly type: 'commit'; readonly change: StoredChange; readonly revision: CanvasRevision }
