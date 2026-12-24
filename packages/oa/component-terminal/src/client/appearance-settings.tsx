/** What terminals take from the appearance settings, and their page of the settings, where each can be set for them alone. */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { InheritedItem } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { PropsLocale, PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'

const ID = 'openatelier.terminal'

/** The rows of the page in their order, with other words they are looked for by. */
const ROWS = [
  { item: 'codeFontFamily', words: ['font', 'nerd font'] },
  { item: 'codeFontSize', words: ['size'] },
] as const satisfies readonly { readonly item: InheritedItem; readonly words: readonly string[] }[]

function TerminalSettings({ renderFactorySlot, t }: PropsRenderFactories & PropsLocale<'oaTerminal'>): ReactNode {
  return renderFactorySlot('oa.settings.inherited', { id: ID, rows: ROWS.map(({ item }) => ({ item, name: t(`settings.${item}`) })) })
}

/**
 * Let terminals follow the appearance settings, and fill their page of the settings.
 * @param ctx - the plugin's context.
 * @param t - the plugin's copy.
 * @returns how terminals are drawn.
 */
export function followAppearance(ctx: Context, t: TranslateNS<'oaTerminal'>): ReturnType<Context['appearance']['look']> {
  ctx.effect(() => ctx.appearance.register({
    id: ID, label: () => t('kind'), settingsPage: SETTINGS_PAGES.terminal, items: ROWS.map(({ item }) => item),
  }), 'component-terminal: appearance')
  ctx.effect(() => ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.terminal, locale: 'oaTerminal',
  }, TerminalSettings)), 'component-terminal: settings page')
  ctx.inject(['settingsPanel'], (scope) => {
    scope.effect(() => scope.settingsPanel.describeRows(SETTINGS_PAGES.terminal, () => ROWS.map(({ item, words }) => ({
      anchor: item, words: [t(`settings.${item}`), ...words],
    }))), 'component-terminal: settings search')
  })
  return ctx.appearance.look(ID)
}
