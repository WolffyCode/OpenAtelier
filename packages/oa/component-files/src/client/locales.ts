/**
 * `oaFiles` namespace dictionaries: what a file tree tab says above its tree. What the tree and its search say comes
 * from DSH's file browser in its own dictionaries.
 * @module
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  kind: '目录树',
  choose: '选择目录…',
  empty: '还没选目录',
  search: '搜索',
  change: '换目录：{directory}',
  chooseFailed: '没能选目录：{reason}',
  changeFailed: '没能换到这个目录，还在原来的目录。',
  unavailable: '目录树没有加载，无法显示这个目录。',
} satisfies Record<string, string>

/** The keys of a file tree tab's copy. */
export type FilesLocaleKey = keyof typeof zh

/** English dictionary, checked against the Chinese keys. */
export const en = {
  kind: 'File tree',
  choose: 'Choose a folder…',
  empty: 'No folder chosen yet',
  search: 'Search',
  change: 'Change folder: {directory}',
  chooseFailed: 'The folder could not be chosen: {reason}',
  changeFailed: 'The folder could not be changed; this is still the previous one.',
  unavailable: 'The file browser is not loaded, so this folder cannot be shown.',
} satisfies Record<FilesLocaleKey, string>

const ja = {
  kind: 'ファイルツリー',
  choose: 'フォルダーを選択…',
  empty: 'フォルダーが未選択です',
  search: '検索',
  change: 'フォルダーを変更: {directory}',
  chooseFailed: 'フォルダーを選択できませんでした: {reason}',
  changeFailed: 'フォルダーを変更できませんでした。元のフォルダーのままです。',
  unavailable: 'ファイルブラウザーが読み込まれていないため、このフォルダーを表示できません。',
} satisfies Record<FilesLocaleKey, string>

const es = {
  kind: 'Árbol de archivos',
  choose: 'Elegir una carpeta…',
  empty: 'Aún no se ha elegido una carpeta',
  search: 'Buscar',
  change: 'Cambiar de carpeta: {directory}',
  chooseFailed: 'No se pudo elegir la carpeta: {reason}',
  changeFailed: 'No se pudo cambiar de carpeta; sigue la anterior.',
  unavailable: 'El explorador de archivos no está cargado, así que no se puede mostrar esta carpeta.',
} satisfies Record<FilesLocaleKey, string>

const fr = {
  kind: 'Arborescence',
  choose: 'Choisir un dossier…',
  empty: 'Aucun dossier choisi',
  search: 'Rechercher',
  change: 'Changer de dossier : {directory}',
  chooseFailed: 'Impossible de choisir le dossier : {reason}',
  changeFailed: 'Impossible de changer de dossier ; le précédent reste affiché.',
  unavailable: 'L’explorateur de fichiers n’est pas chargé, ce dossier ne peut donc pas être affiché.',
} satisfies Record<FilesLocaleKey, string>

const de = {
  kind: 'Dateibaum',
  choose: 'Ordner auswählen…',
  empty: 'Noch kein Ordner ausgewählt',
  search: 'Suchen',
  change: 'Ordner wechseln: {directory}',
  chooseFailed: 'Der Ordner konnte nicht ausgewählt werden: {reason}',
  changeFailed: 'Der Ordner konnte nicht gewechselt werden; es bleibt der bisherige.',
  unavailable: 'Der Dateibrowser ist nicht geladen, daher kann dieser Ordner nicht angezeigt werden.',
} satisfies Record<FilesLocaleKey, string>

const ru = {
  kind: 'Дерево файлов',
  choose: 'Выбрать папку…',
  empty: 'Папка ещё не выбрана',
  search: 'Поиск',
  change: 'Сменить папку: {directory}',
  chooseFailed: 'Не удалось выбрать папку: {reason}',
  changeFailed: 'Не удалось сменить папку; показана прежняя.',
  unavailable: 'Обозреватель файлов не загружен, поэтому эту папку нельзя показать.',
} satisfies Record<FilesLocaleKey, string>

const pt = {
  kind: 'Árvore de arquivos',
  choose: 'Escolher uma pasta…',
  empty: 'Nenhuma pasta escolhida ainda',
  search: 'Pesquisar',
  change: 'Trocar de pasta: {directory}',
  chooseFailed: 'Não foi possível escolher a pasta: {reason}',
  changeFailed: 'Não foi possível trocar de pasta; a anterior continua.',
  unavailable: 'O navegador de arquivos não foi carregado, então esta pasta não pode ser exibida.',
} satisfies Record<FilesLocaleKey, string>

/** Every dictionary, as the locale service takes them. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The file tree tab's own copy. */
    oaFiles: FilesLocaleKey
  }
}
