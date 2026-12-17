/**
 * The commands tab (E4, S12 三, 命令): every command the shortcut service lists, with its keys, run as its menu item
 * would. A command that cannot run now keeps the panel open and says why. 「切换画布」 does not open the canvas list's
 * own switcher from here: it asks which canvas as a second step in the panel (图 07).
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/shell/client/contract'
import { CANVAS_LIST_COMMANDS } from '@openatelier/canvas/client/canvases-contract'
import type { CanvasId } from '@openatelier/canvas/types'
import { derived } from '@openatelier/canvas/client/observable'
import { SEARCH_TOGGLE_COMMAND, searchStep, type SearchItem, type SearchProvider, type SearchStep } from '../contract.ts'
import type { SearchStorage } from './search-model.ts'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'

/** The commands tab comes last (S12 三); plugin tabs sort before it. */
export const COMMANDS_TAB_ORDER = 900
const RECENT_KEY = 'openatelier.search.recent.commands'
const RECENT_LIMIT = 20
/** How long the bar saying why a command cannot run stays. */
const REFUSAL_SHOWN_MS = 2200

/** A command row. */
interface CommandItem extends SearchItem {
  readonly id: ShortcutCommandId
  /** The keycaps of its binding; none while unbound. */
  readonly shortcut: readonly string[]
}

/** A canvas of the 「切换画布」 step. */
interface CanvasItem extends SearchItem {
  readonly id: CanvasId
  readonly color: string
}

/**
 * Keep the commands run from the panel, the latest first.
 * @param storage - where the panel remembers.
 * @returns the ids remembered and how to remember one more.
 */
function recentCommands(storage: SearchStorage) {
  const read = (): readonly string[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]')
      return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : []
    } catch (error) {
      // A damaged entry only loses the recent list; the tab falls back to every command.
      console.warn('search: recent commands unreadable', error)
      return []
    }
  }
  const remember = (id: string): void => {
    const ids = [id, ...read().filter(known => known !== id)].slice(0, RECENT_LIMIT)
    try {
      storage.setItem(RECENT_KEY, JSON.stringify(ids))
    } catch (error) {
      // A full or blocked storage only means the tab forgets this next time.
      console.warn('search: could not remember the command', error)
    }
  }
  return { read, remember }
}

/**
 * The 「切换画布」 step: the canvases, the one shown marked; ↩ shows the canvas chosen.
 * @param ctx - the plugin context with the canvas list.
 * @param t - the panel's copy.
 * @param title - the command's name, the step's crumb.
 * @returns the step.
 */
function canvasStep(ctx: Context, t: TranslateNS<'oaSearch'>, title: string): SearchStep {
  const canvases = derived([ctx.canvases.list], () => ctx.canvases.list.getSnapshot()
    .map((canvas): CanvasItem => ({ id: canvas.id, color: canvas.color, keys: { title: canvas.name } })))
  const provider: SearchProvider<CanvasItem> = {
    id: 'canvases',
    tab: () => title,
    placeholder: () => t('placeholder.canvases'),
    candidates: () => canvases,
    recent: () => canvases.getSnapshot(),
    row: item => ({
      icon: 'canvas-default',
      stripe: projectColorVar(item.color),
      ...item.id === ctx.canvases.current.getSnapshot() ? { right: [{ label: t('badge.current'), tone: 'accent' }] } : {},
    }),
    openTargets: () => [],
    open: (item) => {
      ctx.canvases.switchTo(item.id)
      return undefined
    },
    describeOpen: item => t('describe.switchTo', { name: item.keys.title }),
    emptyHint: () => undefined,
  }
  return searchStep(title, provider)
}

/**
 * The commands tab.
 * @param ctx - the plugin context with the shortcut service, the canvas list and the toasts.
 * @param t - the panel's copy.
 * @param storage - where the panel remembers the commands run from it.
 * @param ownCommands - the panel's own commands, which the tab leaves out.
 * @returns the provider.
 */
export function commandsTab(
  ctx: Context, t: TranslateNS<'oaSearch'>, storage: SearchStorage, ownCommands: readonly string[],
): SearchProvider<CommandItem> {
  const left = new Set([SEARCH_TOGGLE_COMMAND, ...ownCommands])
  const commands = derived([ctx.shortcuts.catalog], () => ctx.shortcuts.catalog.getSnapshot()
    .filter(entry => !left.has(entry.id))
    .map((entry): CommandItem => ({ id: entry.id, shortcut: entry.keys, keys: { title: entry.label, extra: entry.aliases } })))
  const recent = recentCommands(storage)
  const refuse = (text: string): 'stay' => {
    ctx.toasts.show({ kind: 'hint', icon: 'lock', text, ms: REFUSAL_SHOWN_MS })
    return 'stay'
  }
  return {
    id: 'commands',
    tab: () => t('tab.commands'),
    placeholder: () => t('placeholder.commands'),
    order: COMMANDS_TAB_ORDER,
    candidates: () => commands,
    recent: () => {
      const all = commands.getSnapshot()
      const byId = new Map(all.map(item => [item.id as string, item]))
      const used = recent.read().map(id => byId.get(id)).filter(item => item !== undefined)
      return used.length > 0 ? used : all
    },
    row: item => ({ icon: 'general/command', keys: item.shortcut }),
    openTargets: () => [],
    open: (item) => {
      if (item.id === CANVAS_LIST_COMMANDS.openSwitcher) {
        recent.remember(item.id)
        return canvasStep(ctx, t, item.keys.title)
      }
      // The panel stands in for a menu: the command resolves its own target, as from its menu item.
      const result = ctx.shortcuts.run(item.id, { region: 'page', modal: null, target: null })
      if (result.status === 'blocked') return refuse(result.reason)
      if (result.status === 'pass') return refuse(t('command.refused'))
      recent.remember(item.id)
      return undefined
    },
    describeOpen: item => t('describe.run', { name: item.keys.title }),
    emptyHint: () => undefined,
  }
}
