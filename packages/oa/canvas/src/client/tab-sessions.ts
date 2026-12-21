/**
 * One model per tab of a component kind, for a kind whose tabs keep something while their bodies are not drawn: the
 * canvas draws only what is in sight, and a tab scrolled away, behind another tab or on another canvas comes back as it
 * was left. A session begins when its tab appears and ends with the tab, not with its body.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasService, ComponentId, ComponentSummary } from '../contract.ts'
import type { CanvasId } from '../types.ts'
import { ValueSource } from './observable.ts'

/** What a kind keeps for one tab. */
export interface TabSession {
  /** The tab is gone: let go of everything. */
  dispose(): void
}

/** What the sessions read of the canvas, and how one is made. */
export interface TabSessionsOptions<S extends TabSession> {
  readonly canvas: Pick<CanvasService, 'components' | 'currentCanvas'>
  /** The deleted canvases, `ctx.canvases.trash`: the tabs of one are gone with it. */
  readonly trash: HostObservable<readonly { readonly id: string }[]>
  readonly kind: string
  /**
   * Make the session of a tab that appeared.
   * @param tab - the tab as the canvas publishes it.
   * @returns the session; undefined for a tab whose state the kind cannot read.
   */
  readonly create: (tab: ComponentSummary) => S | undefined
}

interface Held<S> {
  readonly session: S
  /** The canvas the tab was last seen on. */
  readonly canvasId: CanvasId
}

/** The sessions of one kind's tabs. */
export class TabSessions<S extends TabSession> {
  private readonly held = new Map<ComponentId, Held<S>>()
  private readonly count = new ValueSource(0)
  private readonly stops: readonly (() => void)[]
  /** Changes when a session begins or ends. */
  readonly changes: HostObservable<number> = this.count

  /** @param options - the canvas, the kind and how a session is made. */
  constructor(private readonly options: TabSessionsOptions<S>) {
    const reconcile = (): void => { this.reconcile() }
    this.stops = [options.canvas.components.subscribe(reconcile), options.trash.subscribe(reconcile)]
    this.reconcile()
  }

  /**
   * A tab's session.
   * @param tabId - the tab.
   * @returns the session; undefined while no open tab of this kind has that id on the canvas shown.
   */
  get(tabId: ComponentId): S | undefined {
    if (!this.isShown(tabId)) return undefined
    // The canvas may tell others of a new tab before it tells this.
    if (!this.held.has(tabId)) this.reconcile()
    return this.held.get(tabId)?.session
  }

  /** End every session, as the kind's plugin is unloaded. */
  dispose(): void {
    for (const stop of this.stops) stop()
    for (const { session } of this.held.values()) session.dispose()
    this.held.clear()
  }

  private isShown(tabId: ComponentId): boolean {
    return this.openTabs().some(tab => tab.id === tabId)
  }

  private openTabs(): readonly ComponentSummary[] {
    return this.options.canvas.components.getSnapshot().filter(tab => tab.kind === this.options.kind && tab.status === 'open')
  }

  private reconcile(): void {
    const canvasId = this.options.canvas.currentCanvas.getSnapshot()
    const open = this.openTabs()
    const openIds = new Set(open.map(tab => tab.id))
    const trashed = new Set(this.options.trash.getSnapshot().map(canvas => canvas.id))
    let hasChanged = false
    for (const [tabId, { session, canvasId: lastSeenOn }] of this.held) {
      const isElsewhere = lastSeenOn !== canvasId && !trashed.has(lastSeenOn)
      if (openIds.has(tabId) || isElsewhere) continue
      this.held.delete(tabId)
      session.dispose()
      hasChanged = true
    }
    for (const tab of open) {
      const known = this.held.get(tab.id)
      const session = known?.session ?? this.options.create(tab)
      if (session === undefined) continue
      this.held.set(tab.id, { session, canvasId })
      hasChanged ||= known === undefined
    }
    if (hasChanged) this.count.set(this.count.getSnapshot() + 1)
  }
}
