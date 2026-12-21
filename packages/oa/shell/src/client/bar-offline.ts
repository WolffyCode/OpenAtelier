/**
 * Which bar buttons need the backend, and why they are grey while the window is not connected to it (S16 一): just
 * opened and not connected yet, every fixed button but settings; cut off while in use, the card kinds. A plugin's own
 * button never greys. The bars and their 「⋯」 read this one rule. The window's link is `ctx.hostStatus`'s, read here
 * and nowhere else in the shell.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { BAR_BUTTON_IDS, BAR_CANVAS_SLOT, type BarButtonGroup } from '../contract.ts'
import type { ShellLocaleKey } from './locales.ts'

/** How the window reaches the backend: connected, not yet since it opened, or cut off while in use. */
export type HostReach = 'connected' | 'starting' | 'down'

/** The fixed buttons that need the backend from the start: all but settings. */
const NEEDS_BACKEND_AT_START: ReadonlySet<string> = new Set([
  BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.minimap, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom,
])

/**
 * How a link's status reads for the bars: a link that never got through is starting, whether still trying or given up
 * on (the waiting page says which); one that had been connected is down.
 * @param status - the link's status.
 * @returns the reach.
 */
export function hostReachOf(status: HostLinkStatus): HostReach {
  if (status.state === 'connected') return 'connected'
  const isAtStart = status.state === 'starting' || (status.state === 'failed' && status.atStart)
  return isAtStart ? 'starting' : 'down'
}

/**
 * Why a bar button cannot be used now (S16 一).
 * @param id - the button's id.
 * @param reach - how the window reaches the backend.
 * @param t - the shell's copy.
 * @param group - the group supplied by the button.
 * @returns the reason, for its tip; undefined while it can be used.
 */
export function offlineReasonOf(
  id: string, reach: HostReach, t: Translate<ShellLocaleKey>, group: BarButtonGroup = 'plugins',
): string | undefined {
  if (reach === 'starting' && group === 'cards') return t('bar.startingCard')
  if (reach === 'starting' && NEEDS_BACKEND_AT_START.has(id)) return t('bar.offlineStarting')
  if (reach === 'down' && group === 'cards') return t('bar.offlineCard')
  return undefined
}

/**
 * Follow how the window reaches the backend. Connected until the hosts plugin publishes the link.
 * @param ctx - the shell's context.
 * @returns the reach.
 */
export function followHostReach(ctx: Context): HostObservable<HostReach> {
  const reach = createSnapshotStore<HostReach>('connected')
  ctx.inject(['hostStatus'], (scope) => {
    scope.effect(() => {
      const status = scope.hostStatus.local.status
      const update = (): void => { reach.set(hostReachOf(status.getSnapshot())) }
      update()
      return status.subscribe(update)
    }, 'shell: backend reach')
  })
  return reach
}

/**
 * Whether a plugin draws the canvas button (the canvas plugin starts once the backend is there).
 * @param ctx - the shell's context.
 * @returns whether the canvas button's slot has an entry.
 */
export function canvasButtonDrawn(ctx: Context): HostObservable<boolean> {
  return {
    getSnapshot: () => ctx.slots.entries(BAR_CANVAS_SLOT).length > 0,
    subscribe: listener => ctx.slots.subscribe(BAR_CANVAS_SLOT, listener),
  }
}
