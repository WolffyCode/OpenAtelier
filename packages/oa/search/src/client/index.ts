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
import type {} from '@openatelier/canvas/client/canvases-contract'
import { primaryKey, shiftPrimaryKey } from '@openatelier/canvas/client/command-keys'
import { derived } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/shell/client/contract'
import { SEARCH_SERVICE, SEARCH_TOGGLE_COMMAND, type FindInTab, type SearchService } from '../contract.ts'
import { dictionaries, type SearchLocaleKey } from './locales.ts'
import { cardsTab, focusOrder } from './card-tab.ts'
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
  toggle: SEARCH_TOGGLE_COMMAND as ShortcutCommandId,
  findInTab: 'search.findInTab' as ShortcutCommandId,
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

/** Browser services search uses. */
export const inject = ['slots', 'locale', 'shortcuts', 'canvas', 'canvases', 'toasts']

/**
 * Provide `ctx.search`, its keys and its panel.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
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
    }
    const releaseService = ctx.reflect.provide(SEARCH_SERVICE, service)
    const releaseToggle = ctx.shortcuts.register({
      id: SEARCH_COMMANDS.toggle, label: () => t('command.toggle'), aliases: ['search', 'search everywhere'],
      defaults: shiftPrimaryKey('KeyF'),
      // A global key (画布交互 §6): it opens the panel from a card's input too, and closes it from the panel's own.
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => ({ status: 'handled', run: () => { model.toggle() } }),
    })
    const releaseFind = ctx.shortcuts.register({
      id: SEARCH_COMMANDS.findInTab, label: () => t('command.findInTab'), aliases: ['find in tab'],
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
    const releaseCommands = model.register(commandsTab(ctx, t, storage, [SEARCH_COMMANDS.findInTab]))
    const releasePanel = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'search.panel', locale: SEARCH_LOCALE,
      inject: () => ({ model, hooks: { view: model.view, canvasLabel } }),
    }, SearchPanel))
    return async () => {
      releasePanel()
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
