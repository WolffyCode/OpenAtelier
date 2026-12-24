/** What conversations take from the appearance settings, and their page of the settings, where each can be set for them alone. */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { InheritedItem } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { PropsLocale, PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'

const ID = 'openatelier.chat'

/** The rows of the page in their order, with other words they are looked for by. */
const ROWS = [
  { item: 'textFontSize', words: ['size'] },
  { item: 'codeTheme', words: ['theme', 'color'] },
  { item: 'codeFontFamily', words: ['font'] },
  { item: 'codeFontSize', words: ['size'] },
  { item: 'codeLineNumbers', words: ['line number'] },
  { item: 'codeWrap', words: ['wrap'] },
] as const satisfies readonly { readonly item: InheritedItem; readonly words: readonly string[] }[]

function ChatSettings({ renderFactorySlot, t }: PropsRenderFactories & PropsLocale<'oaChat'>): ReactNode {
  return renderFactorySlot('oa.settings.inherited', { id: ID, rows: ROWS.map(({ item }) => ({ item, name: t(`settings.${item}`) })) })
}

/**
 * Let conversations follow the appearance settings, and fill their page of the settings.
 * @param ctx - the plugin's context.
 * @param t - the plugin's copy.
 * @returns how conversations are drawn.
 */
export function followAppearance(ctx: Context, t: TranslateNS<'oaChat'>): ReturnType<Context['appearance']['look']> {
  ctx.effect(() => ctx.appearance.register({
    id: ID, label: () => t('chat'), settingsPage: SETTINGS_PAGES.chat, items: ROWS.map(({ item }) => item),
  }), 'component-chat: appearance')
  ctx.effect(() => ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.chat, locale: 'oaChat',
  }, ChatSettings)), 'component-chat: settings page')
  ctx.inject(['settingsPanel'], (scope) => {
    scope.effect(() => scope.settingsPanel.describeRows(SETTINGS_PAGES.chat, () => ROWS.map(({ item, words }) => ({
      anchor: item, words: [t(`settings.${item}`), ...words],
    }))), 'component-chat: settings search')
  })
  return ctx.appearance.look(ID)
}
