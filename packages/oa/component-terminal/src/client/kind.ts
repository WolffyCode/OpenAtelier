/**
 * The terminal kind as the canvas takes it: what a terminal tab is called and drawn as, how the canvas makes one from
 * a grid tab, and what it tells of its tab's name and unfinished work. Built over the terminal tabs, so that the
 * canvas's component contract and the other tests can have the kind without a plugin context.
 * @module
 */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'
import { TERMINAL_KIND } from './contract.ts'
import { terminalStateSchema } from './state.ts'
import type { TerminalTabs } from './tabs.ts'

/** The kind's implementation key: the body slot dispatches on it. */
export const TERMINAL_IMPLEMENTATION = '@openatelier/component-terminal#terminal'
/** Where the kind sits in a grid: after the conversation (10) and the conversation tree (1000), before the browser. */
const GRID_ORDER = 1100
/** A new terminal card opens at the size a grid card has. */
const CARD_SIZE = { w: 480, h: 360 }
const SMALLEST_CARD_SIZE = { w: 260, h: 180 }

/** The plugin's package name, under which it gives its icon. */
export const TERMINAL_PLUGIN = '@openatelier/component-terminal'

/**
 * The terminal kind.
 * @param tabs - the terminal tabs, which start each terminal and tell of each one.
 * @param label - the kind's name, in the window's language.
 * @returns the kind to register with `ctx.canvas.registerType`.
 */
export function terminalKind(tabs: TerminalTabs, label: () => string): CanvasComponentType<typeof TERMINAL_KIND> {
  return {
    kind: TERMINAL_KIND, implementation: TERMINAL_IMPLEMENTATION, label, plugin: TERMINAL_PLUGIN, order: GRID_ORDER,
    defaultSize: CARD_SIZE, minSize: SMALLEST_CARD_SIZE,
    // The shell runs on the computer the card is on; the tab records which one, for when cards can be on others.
    host: 'per-host', multiple: true, state: terminalStateSchema, start: context => tabs.start(context),
    accepts: { [CHAT_SCENES.terminal]: target => terminalStateSchema.safeParse(target).data },
    title: ({ state }) => tabs.titleOf(state.terminalId),
    // A running process is work the canvas asks about before the tab or its card closes.
    unfinished: ({ state }) => tabs.unfinishedOf(state.terminalId),
  }
}
