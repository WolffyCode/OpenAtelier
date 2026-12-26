/**
 * Browser half of the settings: `ctx.settingsPanel`, the gear, the command and the panel over the canvas. The panel
 * lists pages and draws the frame; each page's content belongs to whoever owns what it sets.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@openatelier/hosts/client/contract'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { SETTINGS_PANEL_SERVICE, type SettingsPanelService } from '../contract.ts'
import { FontRow } from './FontRow.tsx'
import { browserFontAccess, InstalledFonts } from './fonts.ts'
import { InheritedRows } from './InheritedRows.tsx'
import { GEAR_ICON, Gear, SETTINGS_OPEN_COMMAND } from './Gear.tsx'
import { dictionaries, SETTINGS_LOCALE } from './locales.ts'
import { builtInPages } from './pages.ts'
import { SettingsModel } from './settings-model.ts'
import { SettingsOverlay, type OnboardingStep } from './SettingsOverlay.tsx'
import type { SettingsNavActions } from './SettingsNav.tsx'
import { SETTINGS_MODAL } from './SettingsPanel.tsx'

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/settings'

/** The settings UI follows the connected user's access and command target. */
export const inject = ['slots', 'shortcuts', 'remoteAccess', 'locale', 'uiSession', 'sessions', 'hosts', 'pluginIcons']

const registrationId = 'openatelier.settings'
/** Where this computer keeps which rows of the tree are folded. */
const FOLDED_KEY = 'openatelier.settings.folded'

function onboardingSteps(ctx: Context): HostObservable<readonly OnboardingStep[]> {
  let version: number | undefined
  let steps: readonly OnboardingStep[] = []
  return {
    getSnapshot() {
      const current = ctx.slots.getVersion('settings.onboarding')
      if (current === version) return steps
      version = current
      steps = ctx.slots.entries('settings.onboarding')
        .map(({ options }) => ({ id: options.id ?? '', order: options.order ?? 0 }))
        .sort((left, right) => left.order - right.order)
      return steps
    },
    subscribe: listener => ctx.slots.subscribe('settings.onboarding', listener),
  }
}

/** Bind the settings button, application command and settings dialog to one panel state.
 * @param ctx - Browser services and the active access grant.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'general/settings', color: 'graphite' })
  ctx.effect(() => ctx.locale.register(SETTINGS_LOCALE, dictionaries), 'settings: copy')
  const t = ctx.locale.bind(SETTINGS_LOCALE)
  const isSearchKey = ({ code, secondCode, meta, control, alt, shift }: ShortcutGesture): boolean => {
    const isMac = ctx.shortcuts.platform === 'macos'
    const isPrimaryAlone = meta === isMac && control !== isMac && !alt && !shift
    return code === 'KeyF' && secondCode === undefined && isPrimaryAlone
  }
  ctx.remoteAccess.whenAccess('settings/describe', function* () {
    const model = new SettingsModel({
      hosts: ctx.hosts.list, ownHostId: ctx.hosts.local,
      groupLabel: group => t(`group.${group}`),
      folded: createSnapshotStore<unknown>([], { persist: { name: FOLDED_KEY } }),
      icons: ctx.pluginIcons,
    })
    for (const page of builtInPages(t)) yield model.register(page)
    yield ctx.locale.subscribe(() => { model.refresh() })
    yield ctx.pluginIcons.revision.subscribe(() => { model.refresh() })
    yield ctx.hosts.list.subscribe(() => { model.refresh() })
    const service: SettingsPanelService = {
      open: (pageId, row) => { model.open(pageId, row) },
      close: () => { model.close() },
      isOpen: { getSnapshot: () => model.view.getSnapshot().isOpen, subscribe: listener => model.view.subscribe(listener) },
      describeRows: (pageId, rows) => model.describeRows(pageId, rows),
      registerPage: page => model.register(page),
      hasPage: pageId => model.has(pageId),
      markPage: (pageId, label, count) => model.mark(pageId, label, count),
      hold: ask => model.hold(ask),
    }
    const open = () => { model.open() }
    let focusSearchField: (() => void) | undefined
    const actions: SettingsNavActions = {
      open: (pageId) => { model.open(pageId) },
      close: () => { model.close() },
      toggle: (key) => { model.toggle(key) },
      search: (query) => { model.search(query) },
      showHost: (hostId) => { model.showHost(hostId) },
      bindSearchField: (focus) => {
        focusSearchField = focus
        return () => { if (focusSearchField === focus) focusSearchField = undefined }
      },
    }
    const fonts = new InstalledFonts(browserFontAccess())
    yield ctx.slots.registerFactory({
      name: 'oa.settings.font', scope: 'root', locale: SETTINGS_LOCALE,
      inject: () => ({ fonts, hooks: { installedFonts: fonts.view } }),
    }, FontRow)
    yield ctx.inject(['appearance', 'theme', 'hostStatus'], (scope) => {
      const { text, code } = scope.theme.fontSizeSpecs
      scope.effect(() => scope.slots.registerFactory({
        name: 'oa.settings.inherited', scope: 'root', locale: SETTINGS_LOCALE,
        inject: () => ({
          appearance: scope.appearance, open: (pageId: string, row?: string) => { model.open(pageId, row) },
          ranges: { textFontSize: text, codeFontSize: code },
          hooks: { appearanceRevision: scope.appearance.revision, link: scope.hostStatus.local.status },
        }),
      }, InheritedRows), 'settings: rows that follow the appearance settings')
    }).dispose
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: registrationId, locale: SETTINGS_LOCALE,
      children: {
        'settings.onboarding': { kind: 'list', scope: 'root' },
        'oa.settings.page': { kind: 'keyed', scope: 'root' },
        'oa.settings.extra': { kind: 'keyed', scope: 'root' },
        'oa.settings.foot': { kind: 'keyed', scope: 'root' },
        'oa.settings.host': { kind: 'single', scope: 'root' },
      },
      inject: () => ({
        actions,
        hooks: {
          view: model.view, hosts: ctx.hosts.list, shortcutCatalog: ctx.shortcuts.catalog,
          steps: onboardingSteps(ctx), commandTarget: ctx.uiSession.surfaces.commandTarget,
        },
      }),
    }, SettingsOverlay))
    yield ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
      name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.settings, locale: SETTINGS_LOCALE,
      inject: () => ({ open, hooks: { shortcutCatalog: ctx.shortcuts.catalog, view: model.view } }),
    }, Gear))
    // The shell lists the gear where its own drawing does not go: its 「⋯」 menu and the bar editor (S11 1.9).
    yield ctx.inject(['barButtons'], (scope) => {
      scope.effect(() => scope.barButtons.describe({
        id: BAR_BUTTON_IDS.settings, icon: GEAR_ICON, command: SETTINGS_OPEN_COMMAND, press: open,
      }), 'settings: gear description')
    }).dispose
    yield ctx.shortcuts.registerModalKeys(SETTINGS_MODAL, gesture => isSearchKey(gesture) ? focusSearchField : undefined)
    yield ctx.shortcuts.register({
      // The replacement settings panel must keep the same command and platform bindings.
      /* jscpd:ignore-start */
      id: SETTINGS_OPEN_COMMAND, icon: GEAR_ICON, label: () => t('command.open'),
      aliases: ['settings', 'preferences'], place: { group: 'canvas', order: 190 },
      defaults: {
        'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
        'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
        'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
        'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'Comma', modifiers: ['primary', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'], modals: [SETTINGS_MODAL],
      /* jscpd:ignore-end */
      resolve({ modal }) {
        if (modal !== null && modal !== SETTINGS_MODAL) {
          return { status: 'blocked', reason: 'modal' }
        }
        return {
          status: 'handled',
          run() {
            if (modal === SETTINGS_MODAL) {
              closeTopModal(document)
            } else {
              open()
            }
          },
        }
      },
    })
    yield ctx.reflect.provide(SETTINGS_PANEL_SERVICE, service)
  })
}
