/** What a restart stops, in every language the client ships; a page that asks before one adds this to its own copy. */

/** Simplified Chinese: the key-set source of truth. */
const zh = {
  'interrupted.chats': '{count} 个对话会停下',
  'interrupted.kept': '重启后能接着聊',
  'interrupted.terminals': '{count} 个终端会关掉',
  'interrupted.none': '没有要停的了',
  'interrupted.separator': '、',
} satisfies Record<string, string>

/** The keys {@link interruptedCopy} brings. */
export type InterruptedLocaleKey = keyof typeof zh

const en: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Chats that stop: {count}',
  'interrupted.kept': 'they can go on afterwards',
  'interrupted.terminals': 'Terminals that close: {count}',
  'interrupted.none': 'Nothing is left to stop',
  'interrupted.separator': ', ',
}

const ja: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': '停止するチャット：{count}',
  'interrupted.kept': '再起動後に続けられます',
  'interrupted.terminals': '閉じるターミナル：{count}',
  'interrupted.none': '停止するものはなくなりました',
  'interrupted.separator': '、',
}

const es: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Chats que se detienen: {count}',
  'interrupted.kept': 'podrán continuar después',
  'interrupted.terminals': 'Terminales que se cierran: {count}',
  'interrupted.none': 'Ya no queda nada que detener',
  'interrupted.separator': ', ',
}

const fr: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Discussions arrêtées : {count}',
  'interrupted.kept': 'elles pourront reprendre ensuite',
  'interrupted.terminals': 'Terminaux fermés : {count}',
  'interrupted.none': 'Il ne reste rien à arrêter',
  'interrupted.separator': ', ',
}

const de: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Angehaltene Chats: {count}',
  'interrupted.kept': 'danach geht es weiter',
  'interrupted.terminals': 'Geschlossene Terminals: {count}',
  'interrupted.none': 'Es gibt nichts mehr anzuhalten',
  'interrupted.separator': ', ',
}

const ru: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Остановится чатов: {count}',
  'interrupted.kept': 'их можно будет продолжить',
  'interrupted.terminals': 'Закроется терминалов: {count}',
  'interrupted.none': 'Останавливать больше нечего',
  'interrupted.separator': ', ',
}

const pt: Record<InterruptedLocaleKey, string> = {
  'interrupted.chats': 'Conversas que param: {count}',
  'interrupted.kept': 'podem continuar depois',
  'interrupted.terminals': 'Terminais que fecham: {count}',
  'interrupted.none': 'Já não há nada para parar',
  'interrupted.separator': ', ',
}

/** The copy per language. */
export const interruptedCopy = { zh, en, ja, es, fr, de, ru, pt }
