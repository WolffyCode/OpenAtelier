/** The shell owns visibility and navigation. Registered sections own their editors. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-general/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { resolveSlotLabel, type HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import { GEAR_ICON, Gear, SETTINGS_OPEN_COMMAND, SettingsOverlay, type PanelState, type Row } from './SettingsOverlay.tsx'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Available while this window can describe settings. */
    settingsPanel: {
      /** Show a registered section or resume the previous one.
       * @param sectionId - Optional section registration id.
       */
      open(sectionId?: string): void
    }
  }
}

/** The settings UI follows the connected user's access and command target. */
export const inject = ['slots', 'shortcuts', 'remoteAccess', 'locale', 'uiSession', 'sessions']

function orderedRows(ctx: Context, slot: 'settings.section' | 'settings.onboarding'): HostObservable<readonly Row[]> {
  let version: number | undefined
  let language: number | undefined
  let rows: Row[] = []
  return {
    getSnapshot() {
      const current = ctx.slots.getVersion(slot)
      const revision = ctx.locale.getSnapshot().revision
      if (current === version && language === revision) {
        return rows
      }
      version = current
      language = revision
      rows = ctx.slots.entries(slot).map(({ options }) => ({
        id: options.id ?? '',
        label: resolveSlotLabel(options.label) ?? '',
        order: options.order ?? 0,
      })).sort((left, right) => left.order - right.order)
      return rows
    },
    subscribe(listener) {
      const releaseSlot = ctx.slots.subscribe(slot, listener)
      const releaseLocale = ctx.locale.subscribe(listener)
      return () => {
        releaseLocale()
        releaseSlot()
      }
    },
  }
}

const sectionSlot = 'settings.section'
const registrationId = 'openatelier.settings'
const modalName = 'settings'
const generalSection = 'general'

/** Bind the settings button, application command and settings dialog to one panel state.
 * @param ctx - Browser services and the active access grant.
 */
export function apply(ctx: Context): void {
  ctx.remoteAccess.whenAccess('settings/describe', () => ctx.slots.inject(sectionSlot, function* () {
    const panel = createSnapshotStore<PanelState>({ open: false, section: generalSection })
    const open = (section = panel.getSnapshot().section) => { panel.set({ open: true, section }) }
    const close = () => { panel.set({ ...panel.getSnapshot(), open: false }) }
    const translate = ctx.locale.bind(modalName)
    const sections = orderedRows(ctx, sectionSlot)
    const steps = orderedRows(ctx, 'settings.onboarding')
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: registrationId, locale: modalName,
      children: { 'settings.onboarding': { kind: 'list', scope: 'root' } },
      inject: () => ({
        open, close,
        hooks: { panel, sections, steps, commandTarget: ctx.uiSession.surfaces.commandTarget },
      }),
    }, SettingsOverlay))
    yield ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
      name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.settings, locale: modalName,
      inject: () => ({ open, hooks: { shortcutCatalog: ctx.shortcuts.catalog } }),
    }, Gear))
    // The shell lists the gear where its own drawing does not go: its 「⋯」 menu and 「栏里放什么…」 (S11 1.9).
    yield ctx.inject(['barButtons'], (scope) => {
      scope.effect(() => scope.barButtons.describe({
        id: BAR_BUTTON_IDS.settings, group: 'system', icon: GEAR_ICON, command: SETTINGS_OPEN_COMMAND, press: () => { open() },
      }), 'settings: gear description')
    }).dispose
    yield ctx.shortcuts.register({
      // The replacement settings panel must keep the same command and platform bindings.
      /* jscpd:ignore-start */
      id: SETTINGS_OPEN_COMMAND, icon: GEAR_ICON, label: () => translate('shortcut.open'),
      aliases: ['settings', 'preferences'],
      defaults: {
        'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
        'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
        'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
        'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'Comma', modifiers: ['primary', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'], modals: [modalName],
      /* jscpd:ignore-end */
      resolve({ modal }) {
        if (modal !== null && modal !== modalName) {
          return { status: 'blocked', reason: 'modal' }
        }
        return {
          status: 'handled',
          run() {
            if (modal === modalName) {
              closeTopModal(document)
            } else {
              open()
            }
          },
        }
      },
    })
    yield ctx.reflect.provide('settingsPanel', { open })
  }))
}
