/** Window-local editing gestures. Only confirmed placements go to the shown canvas. @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarButtonGroup, BarEdge, BarLayout } from '../contract.ts'
import type { BarArrangementStore } from './bar-arrangement.ts'
import { BUILT_IN_BUTTONS, type BarButtonDescriptions } from './bar-buttons.ts'
import { spotOf, type BarSpot, type RegisteredBarButtons } from './bar-layout.ts'

/** Registered groups remain visible when their last button has been placed. */
export interface TrayGroup {
  readonly group: BarButtonGroup
  readonly ids: readonly string[]
}

/**
 * @param registered - active buttons, in slot order.
 * @param descriptions - ordering within a group, including the grid's own order.
 * @param layout - the current canvas, including absent plugins.
 * @returns groups of buttons still available in the tray.
 */
export function trayGroups(registered: RegisteredBarButtons, descriptions: BarButtonDescriptions, layout: BarLayout): TrayGroup[] {
  const groups: Record<BarButtonGroup, string[]> = { cards: [], system: [], plugins: [] }
  const present = new Set<BarButtonGroup>()
  for (const id of registered.keys()) {
    const group = descriptions.get(id)?.group ?? 'plugins'
    present.add(group)
    if (!spotOf(layout, id)) groups[group].push(id)
  }
  const systemOrder = new Map<string, number>(BUILT_IN_BUTTONS.map((id, index) => [id, index]))
  const order = (id: string) => systemOrder.get(id) ?? descriptions.get(id)?.order ?? Number.MAX_SAFE_INTEGER
  const result: TrayGroup[] = []
  for (const group of ['cards', 'system', 'plugins'] as const) {
    if (!present.has(group)) continue
    result.push({ group, ids: groups[group].sort((left, right) => order(left) - order(right)) })
  }
  return result
}

/**
 * @param edge - a clicked empty bar or keyboard destination.
 * @param topSegment - the two top zones have separate ends.
 * @returns the far end of that zone.
 */
export function lastSpot(edge: BarEdge, topSegment: BarSpot['segment'] = 'end'): BarSpot {
  return { edge, segment: edge === 'top' ? topSegment : 'end', index: Number.POSITIVE_INFINITY }
}

/** Indices in the preview exclude the moving button and dormant plugins. */
function storedSpot(layout: BarLayout, registered: RegisteredBarButtons, id: string, spot: BarSpot): BarSpot {
  const row = layout[spot.edge][spot.segment].filter(other => other !== id)
  const before = row.filter(other => registered.has(other))[spot.index]
  const index = before === undefined ? row.length : row.indexOf(before)
  return { ...spot, index }
}

export type ChooserGesture =
  | { readonly kind: 'idle' }
  | { readonly kind: 'picked'; readonly id: string }
  | { readonly kind: 'dragging'; readonly id: string; readonly pointer: number; readonly target: BarSpot | undefined }

const IDLE = { kind: 'idle' } as const

/** Editing a placement never runs a button's command. */
export class BarChooserModel {
  private readonly visible = createSnapshotStore(false)
  readonly isOpen: HostObservable<boolean> = this.visible
  private readonly gesture = createSnapshotStore<ChooserGesture>(IDLE)
  readonly state: HostObservable<ChooserGesture> = this.gesture
  private readonly stops: readonly (() => void)[]

  constructor(private readonly bars: BarArrangementStore, private readonly registered: HostObservable<RegisteredBarButtons>) {
    this.stops = [
      bars.currentCanvas.subscribe(this.cancel),
      bars.layout.subscribe(this.cancel),
      registered.subscribe(this.cancel),
    ]
  }

  open = (): void => { this.visible.set(true) }

  close = (): void => {
    this.cancel()
    this.visible.set(false)
  }

  escape = (): void => {
    if (this.state.getSnapshot().kind === 'idle') this.close()
    else this.cancel()
  }

  dispose(): void {
    this.close()
    for (const stop of this.stops) stop()
  }

  cancel = (): void => { this.gesture.set(IDLE) }

  pick(id: string): void {
    if (!this.visible.getSnapshot() || !this.registered.getSnapshot().has(id)) return
    const active = this.state.getSnapshot()
    if (active.kind === 'dragging') return
    if (active.kind === 'picked' && active.id === id) this.cancel()
    else this.gesture.set({ kind: 'picked', id })
  }

  placePicked(spot: BarSpot): void {
    const active = this.state.getSnapshot()
    if (active.kind === 'picked') this.commit(active.id, spot)
  }

  removePicked(): void {
    const active = this.state.getSnapshot()
    if (active.kind === 'picked' && spotOf(this.bars.layout.getSnapshot(), active.id)) this.commit(active.id, undefined)
  }

  begin(id: string, pointer: number): void {
    if (!this.visible.getSnapshot() || !this.registered.getSnapshot().has(id)) return
    if (this.state.getSnapshot().kind === 'dragging') return
    this.gesture.set({ kind: 'dragging', id, pointer, target: undefined })
  }

  over(pointer: number, target: BarSpot | undefined): void {
    const active = this.state.getSnapshot()
    if (active.kind !== 'dragging' || active.pointer !== pointer) return
    this.gesture.set({ ...active, target })
  }

  drop(pointer: number): void {
    const active = this.state.getSnapshot()
    if (active.kind !== 'dragging' || active.pointer !== pointer) return
    this.commit(active.id, active.target)
  }

  reset(): void {
    if (!this.visible.getSnapshot()) return
    this.cancel()
    this.bars.reset()
  }

  private commit(id: string, target: BarSpot | undefined): void {
    const layout = this.bars.layout.getSnapshot()
    const registered = this.registered.getSnapshot()
    this.cancel()
    if (!registered.has(id)) return
    const origin = spotOf(layout, id)
    if (!target) {
      if (origin) this.bars.place(id, undefined)
      return
    }
    const destination = storedSpot(layout, registered, id, target)
    if (origin?.edge === destination.edge && origin.segment === destination.segment && origin.index === destination.index) return
    this.bars.place(id, destination)
  }
}
