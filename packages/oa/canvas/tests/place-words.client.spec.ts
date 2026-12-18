/**
 * How a place is said (S11 2.10, S12 5.1): word for word what the notice center and the search panel each wrote before the
 * canvas took the words over, in all eight languages.
 */
import { describe, expect, it } from 'vitest'
import type { CardSight, PlaceDescription, PlaceState } from '../src/contract.ts'
import { dictionaries, type CanvasLocaleKey } from '../src/client/locales.ts'
import { wordsOfPlace, wordsOfSide, wordsOfWhereChooser } from '../src/client/place-words.ts'

/** What the two panels wrote, per language (notices where-chooser.ts and search places.ts before 0313 A2). */
const BEFORE = {
  zh: {
    left: '左边',
    leftSecondOfTwo: '左边 · 第 2 个页签',
    otherCanvasSecondOfTwo: '第 2 个页签',
    otherCanvasOnlyTab: '',
    states: ['正在看', '在屏幕外', '缩成摘要', '放大着', ''],
    sides: ['正中', '左边', '右边', '上边', '下边', '左上', '右上', '左下', '右下'],
  },
  en: {
    left: 'Left',
    leftSecondOfTwo: 'Left · tab 2',
    otherCanvasSecondOfTwo: 'Tab 2',
    otherCanvasOnlyTab: '',
    states: ['In sight', 'Off screen', 'Shrunk to a summary', 'Maximized', ''],
    sides: ['Middle', 'Left', 'Right', 'Top', 'Bottom', 'Top left', 'Top right', 'Bottom left', 'Bottom right'],
  },
  ja: {
    left: '左',
    leftSecondOfTwo: '左 · 2 番目のタブ',
    otherCanvasSecondOfTwo: '2 番目のタブ',
    otherCanvasOnlyTab: '',
    states: ['表示中', '画面外', '要約表示', '最大化中', ''],
    sides: ['中央', '左', '右', '上', '下', '左上', '右上', '左下', '右下'],
  },
  es: {
    left: 'Izquierda',
    leftSecondOfTwo: 'Izquierda · pestaña 2',
    otherCanvasSecondOfTwo: 'Pestaña 2',
    otherCanvasOnlyTab: '',
    states: ['A la vista', 'Fuera de pantalla', 'Reducida a resumen', 'Maximizada', ''],
    sides: ['Centro', 'Izquierda', 'Derecha', 'Arriba', 'Abajo', 'Arriba a la izquierda', 'Arriba a la derecha', 'Abajo a la izquierda', 'Abajo a la derecha'],
  },
  fr: {
    left: 'Gauche',
    leftSecondOfTwo: 'Gauche · onglet 2',
    otherCanvasSecondOfTwo: 'Onglet 2',
    otherCanvasOnlyTab: '',
    states: ['Visible', 'Hors écran', 'Réduite en résumé', 'Agrandie', ''],
    sides: ['Centre', 'Gauche', 'Droite', 'Haut', 'Bas', 'En haut à gauche', 'En haut à droite', 'En bas à gauche', 'En bas à droite'],
  },
  de: {
    left: 'Links',
    leftSecondOfTwo: 'Links · Tab 2',
    otherCanvasSecondOfTwo: 'Tab 2',
    otherCanvasOnlyTab: '',
    states: ['Sichtbar', 'Außerhalb', 'Als Zusammenfassung', 'Maximiert', ''],
    sides: ['Mitte', 'Links', 'Rechts', 'Oben', 'Unten', 'Oben links', 'Oben rechts', 'Unten links', 'Unten rechts'],
  },
  ru: {
    left: 'Слева',
    leftSecondOfTwo: 'Слева · вкладка 2',
    otherCanvasSecondOfTwo: 'Вкладка 2',
    otherCanvasOnlyTab: '',
    states: ['На виду', 'За экраном', 'Свёрнута в сводку', 'Развёрнута', ''],
    sides: ['Центр', 'Слева', 'Справа', 'Сверху', 'Снизу', 'Слева сверху', 'Справа сверху', 'Слева снизу', 'Справа снизу'],
  },
  pt: {
    left: 'Esquerda',
    leftSecondOfTwo: 'Esquerda · aba 2',
    otherCanvasSecondOfTwo: 'Aba 2',
    otherCanvasOnlyTab: '',
    states: ['À vista', 'Fora da tela', 'Reduzido a resumo', 'Maximizado', ''],
    sides: ['Centro', 'Esquerda', 'Direita', 'Topo', 'Base', 'Superior esquerdo', 'Superior direito', 'Inferior esquerdo', 'Inferior direito'],
  },
} as const

/** The words the notice center put around its 「去哪一张」 chooser: head, sub, the two notes, the three keys' words. */
const CHOOSER_BEFORE = {
  zh: ['去哪一张？', '「{name}」开在 {count} 张卡里', '当前画布', '会先切过去', '选', '去', '不去'],
  en: ['Which card?', '“{name}” · open in {count} cards', 'Current canvas', 'Switches canvas first', 'pick', 'go', 'stay'],
  ja: ['どのカードへ？', '「{name}」は {count} 枚のカードで開いています', '現在のキャンバス', '先にキャンバスを切り替え', '選択', '移動', '行かない'],
  es: ['¿A qué tarjeta?', '«{name}» está abierta en {count} tarjetas', 'Lienzo actual', 'Cambia de lienzo antes', 'elegir', 'ir', 'no ir'],
  fr: ['Quelle carte ?', '« {name} » est ouverte dans {count} cartes', 'Canevas actuel', 'Change de canevas d’abord', 'choisir', 'aller', 'rester'],
  de: ['Welche Karte?', '„{name}“ ist in {count} Karten geöffnet', 'Aktuelle Leinwand', 'Wechselt zuerst die Leinwand', 'wählen', 'gehen', 'bleiben'],
  ru: ['Какая карточка?', '«{name}» открыто в карточках: {count}', 'Текущий холст', 'Сначала сменит холст', 'выбрать', 'перейти', 'остаться'],
  pt: ['Qual cartão?', '“{name}” está aberto em {count} cartões', 'Tela atual', 'Troca de tela antes', 'escolher', 'ir', 'ficar'],
} as const

const SIDES: readonly CardSight['side'][] = ['center', 'left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']
const STATES: readonly PlaceState[] = ['seen', 'offScreen', 'summarized', 'maximized', 'otherCanvas']

function place(side: CardSight['side'] | undefined, index: number, count: number, state: PlaceState = 'seen'): PlaceDescription {
  return { glyph: 'github/comment', name: { tab: 'tab' }, side, sideOfTabs: { index, count }, state }
}

describe.each(Object.keys(BEFORE) as (keyof typeof BEFORE)[])('the places said in %s', (language) => {
  const dictionary: Readonly<Record<CanvasLocaleKey, string>> = dictionaries[language]
  const t = (key: CanvasLocaleKey, params: Record<string, unknown> = {}) =>
    dictionary[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const before = BEFORE[language]

  it('says the side alone for a card of one tab, the side and which tab for a card of several, only which tab elsewhere', () => {
    expect(wordsOfPlace(place('left', 1, 1), t).where).toBe(before.left)
    expect(wordsOfPlace(place('left', 2, 2), t).where).toBe(before.leftSecondOfTwo)
    expect(wordsOfPlace(place(undefined, 2, 2, 'otherCanvas'), t).where).toBe(before.otherCanvasSecondOfTwo)
    expect(wordsOfPlace(place(undefined, 1, 1, 'otherCanvas'), t).where).toBe(before.otherCanvasOnlyTab)
  })

  it('says every side and every state the same way, nothing for a card on another canvas', () => {
    expect(SIDES.map(side => wordsOfSide(side, t))).toEqual(before.sides)
    expect(STATES.map(state => wordsOfPlace(place('center', 1, 1, state), t).state)).toEqual(before.states)
  })

  it('says the words around a 「去哪一张」 chooser as the notice center did', () => {
    const fill = (template: string) => template.replaceAll('{name}', '修登录被踢出').replaceAll('{count}', '3')
    const said = wordsOfWhereChooser('修登录被踢出', 3, t)
    expect([said.head, said.sub, said.current, said.elsewhere, said.pick, said.go, said.back]).toEqual(CHOOSER_BEFORE[language].map(fill))
  })
})
