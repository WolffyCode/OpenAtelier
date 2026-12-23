/** Words of the choice. */
import type { InEveryLanguage } from '../../locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The choice among a few options. */
    oaChooseCard: keyof typeof zh
  }
}

const zh = { recommended: '推荐', taken: '已选', take: '用这个', taking: '用{name}。' }

/** The words in every language; `taking` is the message sent as the user. */
export const chooseWords: InEveryLanguage<Readonly<Record<keyof typeof zh, string>>> = {
  zh,
  en: { recommended: 'Recommended', taken: 'Chosen', take: 'Use this', taking: 'Use {name}.' },
  ja: { recommended: 'おすすめ', taken: '選択済み', take: 'これにする', taking: '{name}にしてください。' },
  es: { recommended: 'Recomendado', taken: 'Elegido', take: 'Usar este', taking: 'Usa {name}.' },
  fr: { recommended: 'Recommandé', taken: 'Choisi', take: 'Choisir', taking: 'Prends {name}.' },
  de: { recommended: 'Empfohlen', taken: 'Gewählt', take: 'Das nehmen', taking: 'Nimm {name}.' },
  ru: { recommended: 'Советуем', taken: 'Выбрано', take: 'Выбрать', taking: 'Бери {name}.' },
  pt: { recommended: 'Recomendado', taken: 'Escolhido', take: 'Usar este', taking: 'Use {name}.' },
}
