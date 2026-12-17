/**
 * The commands tab (E4, S12 三, 命令): every command the shortcut service lists, with its keys, run as its menu item
 * would. A command that cannot run now keeps the panel open and says why; one with a step registered asks it in the
 * panel instead of running (图 07).
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/shell/client/contract'
import { derived } from '@openatelier/canvas/client/observable'
import { iconNamed, type IconName } from '@openatelier/ui-brand/client/icons'
import { SEARCH_TOGGLE_COMMAND, type CommandStep, type SearchItem, type SearchProvider } from '../contract.ts'
import type { SearchStorage } from './search-model.ts'

/** The end of a command's name that says it asks one more thing before it runs (「换画布模式…」). */
const ASKS_MORE_MARK = '…'

/**
 * A command's name as the crumb of its step: without the mark that it asks more, since the step is that asking
 * (S12 图 07: 「换画布模式」).
 * @param name - the command's name.
 * @returns the crumb.
 */
function crumbOf(name: string): string {
  return name.endsWith(ASKS_MORE_MARK) ? name.slice(0, -ASKS_MORE_MARK.length) : name
}

/** The icon of a command registered without one (S12 图 06: each command draws its own). */
const COMMAND_ICON: IconName = 'general/command'

/** The commands tab comes last (S12 三); plugin tabs sort before it. */
export const COMMANDS_TAB_ORDER = 900
const RECENT_KEY = 'openatelier.search.recent.commands'
const RECENT_LIMIT = 20
/** How long the bar saying why a command cannot run stays. */
const REFUSAL_SHOWN_MS = 2200

/** A command row. */
interface CommandItem extends SearchItem {
  readonly id: ShortcutCommandId
  readonly icon: IconName
  /** The keycaps of its binding; none while unbound. */
  readonly shortcut: readonly string[]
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
 * The commands tab.
 * @param ctx - the plugin context with the shortcut service, the canvas list and the toasts.
 * @param t - the panel's copy.
 * @param storage - where the panel remembers the commands run from it.
 * @param ownCommands - the panel's own commands, which the tab leaves out.
 * @param stepOf - the step a command asks first, if it has one.
 * @returns the provider.
 */
export function commandsTab(
  ctx: Context, t: TranslateNS<'oaSearch'>, storage: SearchStorage, ownCommands: readonly string[],
  stepOf: (command: ShortcutCommandId) => CommandStep | undefined,
): SearchProvider<CommandItem> {
  const left = new Set([SEARCH_TOGGLE_COMMAND, ...ownCommands])
  const commands = derived([ctx.shortcuts.catalog], () => ctx.shortcuts.catalog.getSnapshot()
    .filter(entry => !left.has(entry.id))
    .map((entry): CommandItem => ({
      id: entry.id,
      icon: entry.icon === undefined ? COMMAND_ICON : iconNamed(entry.icon),
      shortcut: entry.keys,
      keys: { title: entry.label, extra: entry.aliases },
    })))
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
    row: item => ({ icon: item.icon, keys: item.shortcut }),
    openTargets: () => [],
    open: (item) => {
      const step = stepOf(item.id)
      if (step !== undefined) {
        recent.remember(item.id)
        return step(crumbOf(item.keys.title))
      }
      // The panel stands in for a menu: the command resolves its own target, as from its menu item.
      const result = ctx.shortcuts.run(item.id, { region: 'page', modal: null, target: null })
      if (result.status === 'blocked') return refuse(result.reason)
      if (result.status === 'pass') return refuse(t('command.refused'))
      recent.remember(item.id)
      return undefined
    },
    describeOpen: item => ({ icon: item.icon, text: t('describe.run', { name: item.keys.title }) }),
    emptyHint: () => undefined,
  }
}
