/** The name of the plugin's page in the settings. @module */
import type { InEveryLanguage } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The plugin's page in the settings. */
    oaChatCardsPage: 'page'
  }
}

/** The page's name. */
export const pageWords: InEveryLanguage<{ readonly page: string }> = {
  zh: { page: '对话组件' },
  en: { page: 'Chat components' },
  ja: { page: 'チャットコンポーネント' },
  es: { page: 'Componentes del chat' },
  fr: { page: 'Composants de discussion' },
  de: { page: 'Chat-Komponenten' },
  ru: { page: 'Компоненты чата' },
  pt: { page: 'Componentes da conversa' },
}
