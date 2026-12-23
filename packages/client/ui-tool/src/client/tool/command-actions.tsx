/** The two things a recorded command is mostly used for, taken from its menu and drawn as buttons beside it. */
import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { ContextMenuTarget, MenuActionView, MenuResolution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { IconRefreshOutlineRegular, IconTerminalOutlineRegular, type TerminalBlockAction } from '@deepseek-ai/dsh-client-ui-primitives/client'

type CommandTarget = Extract<ContextMenuTarget, { kind: 'shell-command' }>

/** The menu a command row reads its buttons from. */
export interface CommandMenuInjected {
  /**
   * Resolve the command's menu without opening it.
   * @param target - the recorded command.
   * @returns an owned resolution; undefined while no menu service is loaded.
   */
  resolveCommandMenu: (target: CommandTarget) => MenuResolution | undefined
}

const AGAIN = 'again'
/** In the order they are drawn. */
const BUTTONS: readonly { readonly action: string; readonly icon: ReactNode }[] = [
  { action: AGAIN, icon: <IconRefreshOutlineRegular size={14} /> },
  { action: 'open', icon: <IconTerminalOutlineRegular size={14} /> },
]
const NO_ACTIONS: readonly MenuActionView[] = []

/** A menu kept resolved while it is subscribed to. Picking an action uses a resolution up, so a new one follows. */
function liveMenu(resolve: () => MenuResolution | undefined) {
  let resolution: MenuResolution | undefined
  let detach: (() => void) | undefined
  let notify = (): void => {}
  const start = (): void => {
    resolution = resolve()
    detach = resolution?.source.subscribe(notify)
  }
  const stop = (): void => {
    detach?.()
    resolution?.dispose()
    resolution = undefined
  }
  return {
    getSnapshot: () => resolution?.source.getSnapshot() ?? NO_ACTIONS,
    subscribe: (listener: () => void) => {
      notify = listener
      start()
      return stop
    },
    select: (id: string) => {
      resolution?.select(id)
      stop()
      start()
      notify()
    },
  }
}

/**
 * The buttons of a command.
 * @param resolve - reads the command's menu.
 * @param target - the recorded command; undefined while its output is not shown.
 * @param isRunning - a command still running is not offered again.
 * @returns the buttons whose actions the menu has.
 */
export function useCommandActions(
  resolve: CommandMenuInjected['resolveCommandMenu'], target: CommandTarget | undefined, isRunning: boolean,
): readonly TerminalBlockAction[] {
  const menu = useMemo(() => liveMenu(() => target === undefined ? undefined : resolve(target)), [resolve, target])
  const views = useSyncExternalStore(menu.subscribe, menu.getSnapshot)
  return useMemo(() => BUTTONS.flatMap(({ action, icon }) => {
    // A resolved id carries its provider's id in front.
    const view = views.find(candidate => candidate.id.endsWith(`/${action}`))
    if (view === undefined || (isRunning && action === AGAIN)) return []
    const refusal = view.disabled ? view.disabledReason ?? view.label : undefined
    return [{ id: view.id, label: view.label, refusal, icon, run: () => { menu.select(view.id) } }]
  }), [isRunning, menu, views])
}
