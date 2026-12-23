/** The languages of the cards, and the words of the parts they share. */

/** A dictionary in every language of the software. */
export type InEveryLanguage<Words> = Readonly<Record<'zh' | 'en' | 'ja' | 'es' | 'fr' | 'de' | 'ru' | 'pt', Words>>

const zh = {
  seeAll: '看每一个', close: '收起', all: '全部', openLine: '打开第 {line} 行', openFile: '打开文件', opened: '已打开',
}

/** Words of the shared parts. A card that uses the parts spreads them into its own dictionary. */
export const partWords: InEveryLanguage<Readonly<Record<keyof typeof zh, string>>> = {
  zh,
  en: {
    seeAll: 'Show each one', close: 'Collapse', all: 'All', openLine: 'Open line {line}', openFile: 'Open file', opened: 'Opened',
  },
  ja: {
    seeAll: 'すべて表示', close: '折りたたむ', all: 'すべて', openLine: '{line} 行目を開く', openFile: 'ファイルを開く', opened: '開きました',
  },
  es: {
    seeAll: 'Ver cada uno', close: 'Contraer', all: 'Todo', openLine: 'Abrir línea {line}', openFile: 'Abrir archivo', opened: 'Abierto',
  },
  fr: {
    seeAll: 'Tout voir', close: 'Réduire', all: 'Tout', openLine: 'Ouvrir la ligne {line}', openFile: 'Ouvrir le fichier', opened: 'Ouvert',
  },
  de: {
    seeAll: 'Alle anzeigen', close: 'Einklappen', all: 'Alle', openLine: 'Zeile {line} öffnen', openFile: 'Datei öffnen', opened: 'Geöffnet',
  },
  ru: {
    seeAll: 'Показать все', close: 'Свернуть', all: 'Все', openLine: 'Открыть строку {line}', openFile: 'Открыть файл', opened: 'Открыто',
  },
  pt: {
    seeAll: 'Ver cada um', close: 'Recolher', all: 'Tudo', openLine: 'Abrir linha {line}', openFile: 'Abrir arquivo', opened: 'Aberto',
  },
}
