/** Browser shell owning the root, the navigation lifetime, the OpenAtelier theme. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import {
  CANVAS_TONE_SERVICE, BAR_ARRANGEMENT_SERVICE, BAR_EDITOR_SLOT, BAR_BUTTONS_SERVICE, BAR_CONTROLS_SERVICE,
  BAR_INSETS_SERVICE, BAR_VISIBILITY_SERVICE,
  BARS_ASIDE_SERVICE, CONFIRM_SERVICE, TOASTS_SERVICE, barMenuPoint, type BarEdge, type ConfirmService, type ToastService,
} from '../contract.ts'
import type { ContextMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { NAMED_MENU_ICON, NamedMenuIcon } from '@openatelier/ui-brand/client/icons'
import { BarArrangementStore, TOGGLE_BARS_COMMAND, TOGGLE_BARS_ICON } from './bar-arrangement.ts'
import { bootedArrangement } from '../boot/snapshot.ts'
import { BAR_OVERFLOW_MENU_TARGET, barControls, registerBarMenus, registerOverflowMenu } from './bar-menus.ts'
import { BarButtonDescriptionStore, registeredBarButtons } from './bar-buttons.ts'
import { drawnButtonAnchor, type BarActions } from './Bars.tsx'
import { BarEditor } from './BarEditor.tsx'
import { followBarInsets, insetsOfArrangement } from './bar-insets.ts'
import { BarMeasures } from './bar-measures.ts'
import { BarsAside } from './bars-aside.ts'
import { canvasButtonDrawn, followHostReach } from './bar-offline.ts'
import { shiftPrimaryKey } from '../command-keys.ts'
import { ShellLayout } from './layout.ts'
import { dictionaries, type ShellLocaleKey } from './locales.ts'
import { ConfirmModel, ToastModel } from './overlay-models.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from './theme-tokens.ts'
import { ShellFrame } from './ShellFrame.tsx'
import { CanvasTonePresenter } from './canvas-tone.ts'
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


/** Keep root slots, layout and theme scoped to this activation.
 * @param ctx - Browser context with the Session surface registry.
 */
export function apply(ctx: Context): void {
  // The shown canvas's bars (S11 1.4 第 6 条), kept with the canvas: the menus and the frame share this one view of them.
  const barButtons = registeredBarButtons(ctx)
  const bars = new BarArrangementStore(
    bootedArrangement(window.localStorage), arrangement => insetsOfArrangement(arrangement, barButtons.getSnapshot()),
  )
  const barsAside = new BarsAside()
  const barButtonDescriptions = new BarButtonDescriptionStore(id => drawnButtonAnchor(id, bars.layout.getSnapshot()))
  const barInsets = followBarInsets({ layout: bars.layout, registered: barButtons, visibility: bars.visibility })
  const hostReach = followHostReach(ctx)
  const isCanvasButtonDrawn = canvasButtonDrawn(ctx)
  // The shared menu comes with its own plugin, after the frame may already draw a 「⋯」; until then it opens nothing.
  let contextMenus: ContextMenus | undefined
  const openOverflow = (edge: BarEdge, ids: readonly string[], anchor: HTMLElement) => {
    contextMenus?.open({ kind: BAR_OVERFLOW_MENU_TARGET, value: { edge, ids } }, barMenuPoint(anchor))
  }
  const keys = createSnapshotStore<ReadonlyMap<string, readonly string[]>>(new Map())
  const measures = new BarMeasures()
  const barActions: BarActions = { measures, openOverflow, place: (id, spot) => { bars.place(id, spot) } }
  ctx.slots.inject(BAR_EDITOR_SLOT, () => ctx.slots.register({
    name: BAR_EDITOR_SLOT, locale: SHELL_LOCALE,
    inject: () => ({ registered: barButtons, measures, hooks: { barButtons, barButtonDescriptions, buttonKeys: keys } }),
  }, BarEditor))
  ctx.inject(['contextMenus'], (scope) => {
    scope.effect(() => registerBarMenus(
      scope.contextMenus, bars, scope.locale.bind(SHELL_LOCALE),
    ), 'shell: bar menus')
    scope.effect(() => registerOverflowMenu(
      scope.contextMenus, { descriptions: barButtonDescriptions, registered: barButtons, hostReach }, scope.locale.bind(SHELL_LOCALE),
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
      const catalog = scope.shortcuts.catalog
      const refresh = () => { keys.set(new Map(catalog.getSnapshot().map(entry => [entry.id, entry.keys]))) }
      refresh()
      const release = catalog.subscribe(refresh)
      return () => {
        release()
        keys.set(new Map())
      }
    }, 'shell: effective keys for the bar editor')
    scope.effect(() => {
      const t = scope.locale.bind(SHELL_LOCALE)
      return scope.shortcuts.register({
        id: TOGGLE_BARS_COMMAND,
        icon: TOGGLE_BARS_ICON,
        label: () => t(bars.visibility.getSnapshot().isHidden ? 'bar.show' : 'bar.hide'),
        aliases: ['hide bars', 'show bars', 'toggle bars'],
        place: { group: 'canvas', order: 180 },
        defaults: shiftPrimaryKey('Backslash'),
        // A global key (画布交互 §6): it works from a card's input too.
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => ({ status: 'handled', run: () => { bars.toggleHidden() } }),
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
    const releaseInsets = ctx.reflect.provide(BAR_INSETS_SERVICE, barInsets)
    const releaseVisibility = ctx.reflect.provide(BAR_VISIBILITY_SERVICE, bars.visibility)
    const releaseAside = ctx.reflect.provide(BARS_ASIDE_SERVICE, barsAside)
    const releaseControls = ctx.reflect.provide(BAR_CONTROLS_SERVICE, barControls(bars, t))
    const releaseArrangement = ctx.reflect.provide(BAR_ARRANGEMENT_SERVICE, bars)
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
          commandTarget: ctx.uiSession.surfaces.commandTarget, barButtons, barLayout: bars.layout,
          barVisibility: bars.visibility, barsAside: barsAside.isAside,
          barButtonDescriptions, barInsets, hostReach, isCanvasButtonDrawn,
        },
        overlays: { toasts, confirm, t },
        bars: barActions,
        bootLook: { storage: window.localStorage, languageOf: () => ctx.locale.getSnapshot().active },
      }),
    }, ShellFrame)
    return async () => {
      releaseRoot()
      releasePanel()
      layout.dispose()
      await releaseLayout()
      await releaseInsets()
      await releaseArrangement()
      await releaseControls()
      await releaseAside()
      await releaseVisibility()
      await releaseDescriptions()
      await releaseConfirm()
      await releaseToasts()
      confirm.dispose()
      toasts.dispose()
      releaseLocale()
    }
  }, 'shell: frame')
  ctx.effect(() => {
    const presenter = new CanvasTonePresenter(document.body)
    const release = ctx.reflect.provide(CANVAS_TONE_SERVICE, presenter)
    return async () => {
      try {
        await release()
      } finally {
        presenter.dispose()
      }
    }
  }, 'shell: canvas tone')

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
