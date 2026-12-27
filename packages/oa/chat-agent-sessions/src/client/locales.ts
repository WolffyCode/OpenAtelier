/** Copy of this package. Each part is with its subject; they share one namespace. */
import { directoryDictionaries } from './directory/locales.ts'
import { errorDictionaries } from './errors/locales.ts'
import { historyDictionaries } from './history/locales.ts'
import { permissionDictionaries } from './permission/locales.ts'
import { queueDictionaries } from './queue/locales.ts'
import { sendDictionaries } from './send/locales.ts'
import { settingsDictionaries } from './settings/locales.ts'

/** The namespace of these words. */
export const NS = 'oaAgentSessions'

const zh = {
  ...directoryDictionaries.zh,
  ...errorDictionaries.zh,
  ...historyDictionaries.zh,
  ...permissionDictionaries.zh,
  ...queueDictionaries.zh,
  ...sendDictionaries.zh,
  ...settingsDictionaries.zh,
}

/** Keys of {@link NS}. */
export type AgentSessionsKey = keyof typeof zh

const en: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.en,
  ...errorDictionaries.en,
  ...historyDictionaries.en,
  ...permissionDictionaries.en,
  ...queueDictionaries.en,
  ...sendDictionaries.en,
  ...settingsDictionaries.en,
}

const ja: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.ja,
  ...errorDictionaries.ja,
  ...historyDictionaries.ja,
  ...permissionDictionaries.ja,
  ...queueDictionaries.ja,
  ...sendDictionaries.ja,
  ...settingsDictionaries.ja,
}

const es: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.es,
  ...errorDictionaries.es,
  ...historyDictionaries.es,
  ...permissionDictionaries.es,
  ...queueDictionaries.es,
  ...sendDictionaries.es,
  ...settingsDictionaries.es,
}

const fr: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.fr,
  ...errorDictionaries.fr,
  ...historyDictionaries.fr,
  ...permissionDictionaries.fr,
  ...queueDictionaries.fr,
  ...sendDictionaries.fr,
  ...settingsDictionaries.fr,
}

const de: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.de,
  ...errorDictionaries.de,
  ...historyDictionaries.de,
  ...permissionDictionaries.de,
  ...queueDictionaries.de,
  ...sendDictionaries.de,
  ...settingsDictionaries.de,
}

const ru: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.ru,
  ...errorDictionaries.ru,
  ...historyDictionaries.ru,
  ...permissionDictionaries.ru,
  ...queueDictionaries.ru,
  ...sendDictionaries.ru,
  ...settingsDictionaries.ru,
}

const pt: Record<AgentSessionsKey, string> = {
  ...directoryDictionaries.pt,
  ...errorDictionaries.pt,
  ...historyDictionaries.pt,
  ...permissionDictionaries.pt,
  ...queueDictionaries.pt,
  ...sendDictionaries.pt,
  ...settingsDictionaries.pt,
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaAgentSessions: AgentSessionsKey
  }
}

/** Dictionaries registered under {@link NS}. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }
