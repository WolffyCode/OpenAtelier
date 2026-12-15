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
 * One change: a whole record put into its table, or a record deleted by id. The browser sends a list of them as one
 * ordered write; the follow stream sends each committed one back.
 */
export type CanvasChange =
  | { readonly type: 'canvas'; readonly value: CanvasRecord }
  | { readonly type: 'card'; readonly value: CardRecord }
  | { readonly type: 'component'; readonly value: ComponentRecord }
  | { readonly type: 'delete'; readonly table: CanvasTable; readonly id: string }

/** Frames of the follow stream: the whole snapshot first, then each committed change. */
export type CanvasFollowFrame = { readonly type: 'baseline'; readonly value: CanvasSnapshot } | CanvasChange
