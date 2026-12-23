/** Words of the conversation cards. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** The dictionary's namespace. */
export const NS = 'oaChatCards'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Conversation cards. */
    oaChatCards: keyof typeof zh
  }
}

/** Simplified Chinese dictionary and key source. */
export const zh = {
  seeAll: '看每一个', close: '收起', all: '全部', openLine: '打开第 {line} 行', openFile: '打开文件', opened: '已打开',
}

type Words = Record<keyof typeof zh, string>

/** English dictionary. */
export const en: Words = {
  seeAll: 'Show each one', close: 'Collapse', all: 'All', openLine: 'Open line {line}', openFile: 'Open file', opened: 'Opened',
}

/** Japanese dictionary. */
export const ja: Words = {
  seeAll: 'すべて表示', close: '折りたたむ', all: 'すべて', openLine: '{line} 行目を開く', openFile: 'ファイルを開く', opened: '開きました',
}

/** Spanish dictionary. */
export const es: Words = {
  seeAll: 'Ver cada uno', close: 'Contraer', all: 'Todo', openLine: 'Abrir línea {line}', openFile: 'Abrir archivo', opened: 'Abierto',
}

/** French dictionary. */
export const fr: Words = {
  seeAll: 'Tout voir', close: 'Réduire', all: 'Tout', openLine: 'Ouvrir la ligne {line}', openFile: 'Ouvrir le fichier', opened: 'Ouvert',
}

/** German dictionary. */
export const de: Words = {
  seeAll: 'Alle anzeigen', close: 'Einklappen', all: 'Alle', openLine: 'Zeile {line} öffnen', openFile: 'Datei öffnen', opened: 'Geöffnet',
}

/** Russian dictionary. */
export const ru: Words = {
  seeAll: 'Показать все', close: 'Свернуть', all: 'Все', openLine: 'Открыть строку {line}', openFile: 'Открыть файл', opened: 'Открыто',
}

/** Portuguese dictionary. */
export const pt: Words = {
  seeAll: 'Ver cada um', close: 'Recolher', all: 'Tudo', openLine: 'Abrir linha {line}', openFile: 'Abrir arquivo', opened: 'Aberto',
}
