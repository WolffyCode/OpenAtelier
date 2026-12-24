/**
 * Browser half of the shortcuts page: fills the page of that name in the settings, and registers the command that opens
 * the settings on it.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { dictionaries, SHORTCUTS_LOCALE } from './locales.ts'
import { ShortcutsModel } from './shortcuts-model.ts'
import { ShortcutsPage } from './ShortcutsPage.tsx'

/** The page follows the settings: it is there while this window may read them. */
export const inject = ['slots', 'shortcuts', 'locale', 'settingsPanel']

/** The command that opens the page; what a user bound it to is kept under this id. */
const OPEN_COMMAND = 'shortcuts.open' as ShortcutCommandId
/** The settings' `data-shortcut-modal`: the command turns the open panel to the page. */
const SETTINGS_MODAL = 'settings'

/**
 * Fill the page and register its command.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(SHORTCUTS_LOCALE, dictionaries), 'settings-shortcuts: copy')
  const t = ctx.locale.bind(SHORTCUTS_LOCALE)
  const model = new ShortcutsModel({ shortcuts: ctx.shortcuts, t, language: () => ctx.locale.getSnapshot().active })
  ctx.effect(() => model.follow(), 'settings-shortcuts: follow the service')
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.shortcuts, locale: SHORTCUTS_LOCALE,
    inject: () => ({ model, hooks: { view: model.view } }),
  }, ShortcutsPage))
  const slash = { code: 'Slash', modifiers: ['primary'] } as const
  ctx.effect(() => ctx.shortcuts.register({
    id: OPEN_COMMAND, icon: 'lucide/keyboard', label: () => t('command.open'), aliases: ['shortcuts', 'keyboard shortcuts'],
    place: { group: 'canvas', order: 200 },
    defaults: {
      'desktop:macos': slash, 'desktop:windows': slash, 'desktop:linux': slash, 'web:macos': slash, 'web:windows': slash, 'web:linux': slash,
    },
    regions: ['page', 'editable', 'terminal'], modals: [SETTINGS_MODAL],
    resolve: ({ modal }) => {
      if (modal !== null && modal !== SETTINGS_MODAL) return { status: 'blocked', reason: 'modal' }
      return { status: 'handled', run: () => { ctx.settingsPanel.open(SETTINGS_PAGES.shortcuts) } }
    },
  }), 'settings-shortcuts: open command')
}
