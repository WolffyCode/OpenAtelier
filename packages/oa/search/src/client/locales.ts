/** Copy of the search panel (S12), in every language the client ships. */

export const zh = {
  'command.toggle': '搜索',
  'command.findInTab': '在页签里查找',
  'panel.label': '搜索',
  'input.turnTabs': '换页签',
  'tab.plugin': '插件',
  'scope.only': '只搜「{name}」',
  'footer.select': '选择',
  'footer.open': '打开',
  'footer.choose': '选定',
  'footer.back': '上一步',
  'footer.turnTabs': '换页签',
  'results.none': '没找到',
} satisfies Record<string, string>

/** Keys of the `oaSearch` namespace. */
export type SearchLocaleKey = keyof typeof zh

export const en = {
  'command.toggle': 'Search',
  'command.findInTab': 'Find in tab',
  'panel.label': 'Search',
  'input.turnTabs': 'switch tabs',
  'tab.plugin': 'Plugin',
  'scope.only': 'Only “{name}”',
  'footer.select': 'select',
  'footer.open': 'open',
  'footer.choose': 'choose',
  'footer.back': 'back',
  'footer.turnTabs': 'switch tabs',
  'results.none': 'Nothing found',
} satisfies Record<SearchLocaleKey, string>

export const ja = {
  'command.toggle': '検索',
  'command.findInTab': 'タブ内を検索',
  'panel.label': '検索',
  'input.turnTabs': 'タブを切り替え',
  'tab.plugin': 'プラグイン',
  'scope.only': '「{name}」のみ',
  'footer.select': '選択',
  'footer.open': '開く',
  'footer.choose': '決定',
  'footer.back': '戻る',
  'footer.turnTabs': 'タブを切り替え',
  'results.none': '見つかりません',
} satisfies Record<SearchLocaleKey, string>

export const es = {
  'command.toggle': 'Buscar',
  'command.findInTab': 'Buscar en la pestaña',
  'panel.label': 'Buscar',
  'input.turnTabs': 'cambiar de pestaña',
  'tab.plugin': 'Plugin',
  'scope.only': 'Solo «{name}»',
  'footer.select': 'elegir',
  'footer.open': 'abrir',
  'footer.choose': 'elegir',
  'footer.back': 'atrás',
  'footer.turnTabs': 'cambiar de pestaña',
  'results.none': 'No se encontró nada',
} satisfies Record<SearchLocaleKey, string>

export const fr = {
  'command.toggle': 'Rechercher',
  'command.findInTab': 'Rechercher dans l’onglet',
  'panel.label': 'Rechercher',
  'input.turnTabs': 'changer d’onglet',
  'tab.plugin': 'Extension',
  'scope.only': 'Seulement « {name} »',
  'footer.select': 'choisir',
  'footer.open': 'ouvrir',
  'footer.choose': 'valider',
  'footer.back': 'retour',
  'footer.turnTabs': 'changer d’onglet',
  'results.none': 'Aucun résultat',
} satisfies Record<SearchLocaleKey, string>

export const de = {
  'command.toggle': 'Suchen',
  'command.findInTab': 'Im Tab suchen',
  'panel.label': 'Suchen',
  'input.turnTabs': 'Tab wechseln',
  'tab.plugin': 'Plugin',
  'scope.only': 'Nur „{name}“',
  'footer.select': 'auswählen',
  'footer.open': 'öffnen',
  'footer.choose': 'übernehmen',
  'footer.back': 'zurück',
  'footer.turnTabs': 'Tab wechseln',
  'results.none': 'Nichts gefunden',
} satisfies Record<SearchLocaleKey, string>

export const ru = {
  'command.toggle': 'Поиск',
  'command.findInTab': 'Найти во вкладке',
  'panel.label': 'Поиск',
  'input.turnTabs': 'сменить вкладку',
  'tab.plugin': 'Плагин',
  'scope.only': 'Только «{name}»',
  'footer.select': 'выбрать',
  'footer.open': 'открыть',
  'footer.choose': 'выбрать',
  'footer.back': 'назад',
  'footer.turnTabs': 'сменить вкладку',
  'results.none': 'Ничего не найдено',
} satisfies Record<SearchLocaleKey, string>

export const pt = {
  'command.toggle': 'Pesquisar',
  'command.findInTab': 'Procurar na aba',
  'panel.label': 'Pesquisar',
  'input.turnTabs': 'trocar de aba',
  'tab.plugin': 'Plugin',
  'scope.only': 'Só “{name}”',
  'footer.select': 'selecionar',
  'footer.open': 'abrir',
  'footer.choose': 'escolher',
  'footer.back': 'voltar',
  'footer.turnTabs': 'trocar de aba',
  'results.none': 'Nada encontrado',
} satisfies Record<SearchLocaleKey, string>

export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }
