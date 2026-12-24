/**
 * Browser half of the search plugin (E4, S12): `ctx.search` for the tabs, ⇧⌘F to open and close the panel, ⌘F handed
 * to the focused tab, and the panel drawn over the canvas in the shell's overlay.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/canvas/client/contract'
import { CANVAS_LIST_COMMANDS, CANVAS_MODE_COMMAND } from '@openatelier/canvas/client/canvases-contract'
import { primaryKey, shiftPrimaryKey } from '@openatelier/shell/client/command-keys'
import { derived } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/shell/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import {
  FIND_IN_TAB_COMMAND, SEARCH_SERVICE, SEARCH_TOGGLE_COMMAND, SEARCH_TOGGLE_ICON, type CommandStep, type FindInTab, type SearchService,
} from '../contract.ts'
import { dictionaries, type SearchLocaleKey } from './locales.ts'
import { cardsTab, focusOrder } from './card-tab.ts'
import { canvasModeStep, canvasSwitchStep } from './canvas-steps.ts'
import { commandsTab } from './command-tab.ts'
import { placeDescriber } from './places.ts'
import { SearchModel } from './search-model.ts'
import { SearchPanel, type SearchCanvasLabel } from './SearchPanel.tsx'

/** The search copy namespace. */
export const SEARCH_LOCALE = 'oaSearch'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The search panel. */
    oaSearch: SearchLocaleKey
  }
}

/** Ids of the search commands. */
export const SEARCH_COMMANDS = {
  toggle: SEARCH_TOGGLE_COMMAND,
  findInTab: FIND_IN_TAB_COMMAND,
} as const

/**
 * The canvas shown, as the panel's「只搜」mark names it: one object per change of its name or color.
 * @param ctx - the plugin context with the canvas list.
 * @returns the label, undefined before the list has the canvas.
 */
function canvasLabelOf(ctx: Context): HostObservable<SearchCanvasLabel | undefined> {
  return derived([ctx.canvases.current, ctx.canvases.list], () => {
    const current = ctx.canvases.current.getSnapshot()
    const summary = ctx.canvases.list.getSnapshot().find(canvas => canvas.id === current)
    return summary === undefined ? undefined : { name: summary.name, color: summary.color }
  }, (left, right) => left?.name === right?.name && left?.color === right?.color)
}

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/search'

/** Browser services search uses. */
export const inject = ['slots', 'locale', 'shortcuts', 'canvas', 'canvases', 'toasts']

/**
 * Provide `ctx.search`, its keys and its panel.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'general/search', color: 'graphite' })
  ctx.effect(() => {
    const releaseLocale = ctx.locale.register(SEARCH_LOCALE, dictionaries)
    const t = ctx.locale.bind(SEARCH_LOCALE)
    const storage = window.localStorage
    const model = new SearchModel({
      canvas: ctx.canvases.current,
      storage,
      describePlace: placeDescriber(ctx, t),
      chooserCopy: (item, count) => ({ head: t('choice.head'), sub: t('choice.sub', { name: item.keys.title, count }) }),
    })
    const finds = new Map<string, FindInTab>()
    const commandSteps = new Map<string, CommandStep>()
    const canvasLabel = canvasLabelOf(ctx)
    const service: SearchService = {
      register: provider => model.register(provider),
      open: () => { model.open() },
      close: () => { model.close() },
      toggle: () => { model.toggle() },
      isOpen: { getSnapshot: () => model.view.getSnapshot().isOpen, subscribe: listener => model.view.subscribe(listener) },
      registerFind: (componentId, find) => {
        finds.set(componentId, find)
        return () => { if (finds.get(componentId) === find) finds.delete(componentId) }
      },
      registerCommandStep: (command, step) => {
        commandSteps.set(command, step)
        return () => { if (commandSteps.get(command) === step) commandSteps.delete(command) }
      },
    }
    const releaseService = ctx.reflect.provide(SEARCH_SERVICE, service)
    const releaseToggle = ctx.shortcuts.register({
      id: SEARCH_COMMANDS.toggle, icon: SEARCH_TOGGLE_ICON, label: () => t('command.toggle'),
      aliases: ['search', 'search everywhere'], place: { group: 'canvas', order: 10 },
      defaults: shiftPrimaryKey('KeyF'),
      // A global key (画布交互 §6): it opens the panel from a card's input too, and closes it from the panel's own.
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => ({ status: 'handled', run: () => { model.toggle() } }),
    })
    const releaseFind = ctx.shortcuts.register({
      id: SEARCH_COMMANDS.findInTab, label: () => t('command.findInTab'), aliases: ['find in tab'],
      place: { group: 'card', order: 50 },
      defaults: primaryKey('KeyF'),
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      // ⌘F never opens the panel (S12 一.3): it goes to the focused tab, and does nothing where no tab takes it.
      resolve: () => {
        const focused = ctx.canvas.focused.getSnapshot()
        const find = focused === undefined ? undefined : finds.get(focused.componentId)
        return find === undefined ? { status: 'pass' } : { status: 'handled', run: find }
      },
    })
    const focus = focusOrder(ctx)
    const releaseCards = model.register(cardsTab(ctx, t, focus.order))
    const stepOf = (command: ShortcutCommandId) => commandSteps.get(command)
    const releaseCommands = model.register(commandsTab(ctx, t, storage, [SEARCH_COMMANDS.findInTab], stepOf))
    // The canvas's two commands that ask in the panel; the canvas words their choices (search → canvas, never back).
    const releaseSteps = [
      service.registerCommandStep(CANVAS_LIST_COMMANDS.openSwitcher, title => canvasSwitchStep(ctx, t, title)),
      service.registerCommandStep(CANVAS_MODE_COMMAND, title => canvasModeStep(ctx, t, title)),
    ]
    const releasePanel = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'search.panel', locale: SEARCH_LOCALE,
      inject: () => ({ model, hooks: { view: model.view, canvasLabel } }),
    }, SearchPanel))
    return async () => {
      releasePanel()
      for (const release of releaseSteps) release()
      releaseCommands()
      releaseCards()
      focus.dispose()
      releaseFind()
      releaseToggle()
      await releaseService()
      model.dispose()
      releaseLocale()
    }
  }, 'search: panel')
}
