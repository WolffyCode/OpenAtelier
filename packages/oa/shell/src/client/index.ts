/** Browser shell owning the root, the navigation lifetime, the OpenAtelier theme. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import {
  BAR_ATTRIBUTE, BAR_BUTTONS_SERVICE, CONFIRM_SERVICE, TOASTS_SERVICE, type BarEdge, type ConfirmService, type ToastService,
} from '../contract.ts'
import type { ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { NAMED_MENU_ICON, NamedMenuIcon } from '@openatelier/ui-brand/client/icons'
import { BarLayoutStore, registeredBarButtons } from './bar-layout.ts'
import { BAR_OVERFLOW_MENU_TARGET, registerBarMenus, registerOverflowMenu } from './bar-menus.ts'
import { BarButtonDescriptionStore } from './bar-buttons.ts'
import { BarVisibilityStore, TOGGLE_BARS_COMMAND } from './bar-visibility.ts'
import { shiftPrimaryKey } from '../command-keys.ts'
import { ShellLayout } from './layout.ts'
import { dictionaries, type ShellLocaleKey } from './locales.ts'
import { ConfirmModel, ToastModel } from './overlay-models.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from './theme-tokens.ts'
import { ShellFrame, type BarControl } from './ShellFrame.tsx'
import { ThemePresenter } from './theme-presenter.ts'

/** The shell's copy namespace. */
export const SHELL_LOCALE = 'oaShell'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The shell's own overlays. */
    oaShell: ShellLocaleKey
  }
}

/** Browser services needed before mounting the frame. */
export const inject = ['slots', 'theme', 'locale', 'uiSession', 'sessions']

/** How far past a side bar's inner edge the menu of its folded buttons opens (演示页图 24：left = 栏宽 + 6). */
const SIDE_MENU_GAP_PX = 6
/**
 * The shared menu always keeps this far from the point it opens at, below it or, flipped, above it
 * (ui-primitives Menu.module.css `anchor(bottom) + 4px`); the point is set off by it so the menu lands on the line.
 */
const MENU_ANCHOR_GAP_PX = 4

/**
 * Where the menu of a bar's folded buttons opens (S11 1.9, 图 23、24): from the bar's inner edge into the canvas,
 * lined up with the 「⋯」 — below the top row, above the bottom bar, beside a side bar level with the 「⋯」's bottom.
 * @param edge - the bar.
 * @param bar - the bar's box.
 * @param button - its 「⋯」's box.
 * @returns the menu's corner.
 */
function overflowMenuPoint(edge: BarEdge, bar: DOMRect, button: DOMRect): { readonly x: number; readonly y: number } {
  // A side bar's 「⋯」 is at the bottom of the window, so the menu flips above the point: its bottom meets the 「⋯」's.
  if (edge === 'top') return { x: button.left, y: bar.bottom - MENU_ANCHOR_GAP_PX }
  if (edge === 'bottom') return { x: button.left, y: bar.top + MENU_ANCHOR_GAP_PX }
  if (edge === 'left') return { x: bar.right + SIDE_MENU_GAP_PX, y: button.bottom + MENU_ANCHOR_GAP_PX }
  return { x: bar.left - SIDE_MENU_GAP_PX, y: button.bottom + MENU_ANCHOR_GAP_PX }
}

/** Keep root slots, layout and theme scoped to this activation.
 * @param ctx - Browser context with the Session surface registry.
 */
export function apply(ctx: Context): void {
  // One layout for the whole client, kept on the device (S11 1.4 第 6 条); the menus and the frame share it.
  const barLayout = new BarLayoutStore(window.localStorage)
  const barChooser = createSnapshotStore(false)
  const barVisibility = new BarVisibilityStore(window.localStorage)
  const barButtonDescriptions = new BarButtonDescriptionStore()
  const barButtons = registeredBarButtons(ctx)
  // The shared menu comes with its own plugin, after the frame may already draw a 「⋯」; until then it opens nothing.
  let contextMenus: ContextMenus | undefined
  const openOverflow = (edge: BarEdge, ids: readonly string[], anchor: HTMLElement) => {
    const bar = anchor.closest(`[${BAR_ATTRIBUTE}]`)?.getBoundingClientRect() ?? anchor.getBoundingClientRect()
    const point = overflowMenuPoint(edge, bar, anchor.getBoundingClientRect())
    contextMenus?.open({ kind: BAR_OVERFLOW_MENU_TARGET, value: { edge, ids } }, point)
  }
  const bars: BarControl = {
    openOverflow,
    place: (id, spot) => { barLayout.place(id, spot) },
    peek: (edge) => { barVisibility.peek(edge) },
    unpeek: (edge) => { barVisibility.unpeek(edge) },
    placeOn: (id, edge) => {
      if (edge === undefined) barLayout.place(id, undefined)
      else barLayout.moveToEdge(id, edge)
    },
    closeChooser: () => { barChooser.set(false) },
  }
  ctx.inject(['contextMenus'], (scope) => {
    scope.effect(() => {
      const chooseButtons = () => { barChooser.set(true) }
      return registerBarMenus(scope.contextMenus, barLayout, barVisibility, { chooseButtons }, scope.locale.bind(SHELL_LOCALE))
    }, 'shell: bar menus')
    scope.effect(() => registerOverflowMenu(
      scope.contextMenus, { descriptions: barButtonDescriptions, registered: barButtons }, scope.locale.bind(SHELL_LOCALE),
    ), 'shell: overflow menu')
    scope.effect(() => {
      contextMenus = scope.contextMenus
      return () => { contextMenus = undefined }
    }, 'shell: overflow menu opener')
  })
  // The table's icons by name, for every plugin's menu rows: the shell is there from the start, under every menu.
  ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: NAMED_MENU_ICON,
  }, NamedMenuIcon)), 'shell: menu icons by name')
  ctx.inject(['shortcuts'], (scope) => {
    scope.effect(() => {
      const t = scope.locale.bind(SHELL_LOCALE)
      return scope.shortcuts.register({
        id: TOGGLE_BARS_COMMAND,
        label: () => t(barVisibility.getSnapshot().isHidden ? 'bar.showAll' : 'bar.hideAll'),
        aliases: ['hide bars', 'show bars', 'toggle bars'],
        defaults: shiftPrimaryKey('Backslash'),
        // A global key (画布交互 §6): it works from a card's input too.
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => ({ status: 'handled', run: () => { barVisibility.toggleHidden() } }),
      })
    }, 'shell: hide all bars')
  })
  ctx.effect(() => {
    const releaseLocale = ctx.locale.register(SHELL_LOCALE, dictionaries)
    const t = ctx.locale.bind(SHELL_LOCALE)
    const toasts = new ToastModel()
    const confirm = new ConfirmModel()
    const toastService: ToastService = { show: request => toasts.show(request) }
    const confirmService: ConfirmService = { ask: request => confirm.ask(request) }
    const releaseToasts = ctx.reflect.provide(TOASTS_SERVICE, toastService)
    const releaseConfirm = ctx.reflect.provide(CONFIRM_SERVICE, confirmService)
    const releaseDescriptions = ctx.reflect.provide(BAR_BUTTONS_SERVICE, barButtonDescriptions)
    const layout = new ShellLayout()
    const releasePanel = ctx.slots.provideRoot({ hooks: { panelInfo: layout.panelInfo } })
    const releaseLayout = ctx.reflect.provide('layout', layout)
    const releaseRoot = ctx.slots.register({
      name: 'root',
      locale: 'common',
      children: {
        'oa.shell.stage': { kind: 'single', scope: 'root' },
        'oa.shell.bar.canvas': { kind: 'single', scope: 'root' },
        'oa.shell.bar.button': { kind: 'list', scope: 'root' },
        'shell.overlay': { kind: 'list', scope: 'root' },
        'shell.bottom': { kind: 'single', scope: 'root' },
      },
      inject: () => ({
        hooks: {
          commandTarget: ctx.uiSession.surfaces.commandTarget, barButtons, barLayout, barChooser, barVisibility,
          barButtonDescriptions,
        },
        overlays: { toasts, confirm, t },
        bars,
      }),
    }, ShellFrame)
    return async () => {
      releaseRoot()
      releasePanel()
      layout.dispose()
      await releaseLayout()
      await releaseDescriptions()
      await releaseConfirm()
      await releaseToasts()
      confirm.dispose()
      toasts.dispose()
      releaseLocale()
    }
  }, 'shell: frame')
  // The replacement shell owns theme presentation when the original layout is disabled.
  /* jscpd:ignore-start */
  ctx.effect(() => {
    const presenter = new ThemePresenter()
    presenter.start()
    presenter.apply(ctx.theme.getTheme())
    const off = ctx.on('theme/change', (snapshot) => { presenter.apply(snapshot) })
    return () => {
      off()
      presenter.dispose()
    }
  }, 'shell: theme')
  /* jscpd:ignore-end */
  ctx.effect(() => ctx.theme.overrideTokens(THEME_SOURCE, OPENATELIER_THEME_TOKENS), 'shell: OpenAtelier theme tokens')
}
