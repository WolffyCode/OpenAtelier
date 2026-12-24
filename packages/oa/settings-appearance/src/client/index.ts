/**
 * Browser half of the Appearance page: fills the page of that name in the settings with the public appearance settings.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { AppearancePage } from './AppearancePage.tsx'
import { APPEARANCE_LOCALE, dictionaries } from './locales.ts'
import { SEARCHED_ROWS } from './rows.ts'

/** The page follows the settings: it is there while this window may read them. */
export const inject = ['slots', 'locale', 'theme', 'appearance', 'hostStatus', 'settingsPanel']

/**
 * Fill the page.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(APPEARANCE_LOCALE, dictionaries), 'settings-appearance: copy')
  const t = ctx.locale.bind(APPEARANCE_LOCALE)
  ctx.effect(() => ctx.settingsPanel.describeRows(SETTINGS_PAGES.appearance, () => SEARCHED_ROWS.map(({ anchor, names, words }) => ({
    anchor, words: [...names.map(name => t(name)), ...words],
  }))), 'settings-appearance: search')
  ctx.effect(() => ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.appearance, locale: APPEARANCE_LOCALE,
    inject: () => ({
      theme: ctx.theme, appearance: ctx.appearance, open: (pageId: string, row?: string) => { ctx.settingsPanel.open(pageId, row) },
      hooks: { appearanceRevision: ctx.appearance.revision, link: ctx.hostStatus.local.status },
    }),
  }, AppearancePage)), 'settings-appearance: page')
}
