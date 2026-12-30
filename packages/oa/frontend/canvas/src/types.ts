import type { CardRecord, TabRecord, Unavailable } from '@openatelier/frontend-card'
import type { ChoiceList, MenuItem } from '@openatelier/frontend-ui-base'
import type { CanvasBounds, CanvasMode } from './extent.ts'
import type { AreaSize, WorldRect } from './layout/world.ts'

export type ScreenRect = WorldRect
export type StoredExtent = { mode: Exclude<CanvasMode, 'free'>; base: CanvasBounds }

/**
 * A canvas as one window draws it: the shared cards joined with its own camera, focus, stacking and tabs read.
 * No transcript or provider credentials belong in it.
 */
export interface CanvasRecord {
  id: string
  name: string
  color: string
  mode: CanvasMode
  camera: { x: number; y: number; zoom: number }
  focus?: string
  cards: CardRecord[]
  closed: CardRecord[]
  extent?: StoredExtent
}

export type CanvasCommand = 'newCard' | 'newTab' | 'closeCard' | 'closeTab' | 'reopenCard' | 'maximize'
  | 'pin' | 'nextTab' | 'previousTab' | 'zoomIn' | 'zoomOut' | 'actualSize' | 'fitAll' | 'revealFocused'
  | 'panUp' | 'panRight' | 'panLeft' | 'panDown' | 'minimap' | 'arrange' | 'escape'

export interface ComponentEvents {
  closeSelf(): void
  status(title: string, status: string): void
  unavailable?(reason?: Unavailable, recover?: { label: string; run(): void }): void
  update(patch: Partial<TabRecord>): void
  open(scene: string, initial: Partial<TabRecord>, background?: boolean): void
}

export interface ComponentView {
  dispose(): void
  /** Take the caret. Called once the tab shows, after the user opened it or went to it. */
  focus?(): void
  onShow?(): void
  onHide?(): void
  /**
   * How large the canvas draws the tab, 1 at its own size. Comes before every onShow, then with every change while the tab
   * shows, at most once a frame. A maximize or restore gives the final scale immediately, before the frame moves.
   */
  onZoom?(zoom: number, reason?: 'resize'): void
  /** The tab, or the card showing it, is being moved. Its element may change parents before onDragEnd. */
  onDragStart?(): void
  /** Follows every onDragStart once, after the card has its final size. A cancelled move ends the same way. */
  onDragEnd?(): void
  drop?(files: File[]): void
}

export interface LinkItem {
  rule?: 'new' | 'pin'
  id: string
  label: string
  icon: string
  color: string
  accepts: (target: TabRecord) => boolean
}

export interface Tile {
  kind: Exclude<TabRecord['kind'], 'oa:grid'>
  choices?: ChoiceList
  activate?(tab: TabRecord, input?: string): void
  label: string
  glyph: string
  color: string
  same?(present: TabRecord, incoming: TabRecord): boolean
}

export interface CanvasOptions {
  canvas: CanvasRecord
  tiles?: Tile[]
  change(next: CanvasRecord): void
  mount(body: HTMLElement, tab: TabRecord, events: ComponentEvents): ComponentView
  unfinished(tab: TabRecord): readonly string[]
  history(tab?: TabRecord): void
  menu?(card: CardRecord, tab?: TabRecord): MenuItem[]
  extraMenu?(): (MenuItem | null)[]
  barsHidden?(): boolean
  /** Whether the map also appears by itself while the canvas or a card moves. Its command shows it either way. */
  minimapFollows?(): boolean
  links?(tab: TabRecord): LinkItem[]
}

export interface CanvasController {
  sync(next: CanvasRecord): void
  dispose(): void
  refreshExtensions(): void
  area(): AreaSize
  command(name: CanvasCommand): void
  reveal(cardId: string, tabId?: string): void
  zoomTo(zoom: number): void
  chooseFiles(files: File[], x: number, y: number): void
  status(ids: ReadonlySet<string>, title: string, status: string): void
}
