/**
 * `oaEditor` namespace dictionaries: what the file tab says itself. Everything about a file and its reading is said by
 * DSH's document preview in its own dictionaries.
 * @module
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  kind: '文件',
  unavailable: '文件预览没有加载，无法显示这个文件。',
  'excerpt.add': '把选中的 {lines} 行加到对话…',
} satisfies Record<string, string>

/** The keys of a file tab's copy. */
export type EditorLocaleKey = keyof typeof zh

/** English dictionary, checked against the Chinese keys. */
export const en = {
  kind: 'File',
  unavailable: 'The file preview is not loaded, so this file cannot be shown.',
  'excerpt.add': 'Add {lines} selected lines to chat…',
} satisfies Record<EditorLocaleKey, string>

const ja = {
  kind: 'ファイル',
  unavailable: 'ファイルのプレビューが読み込まれていないため、このファイルを表示できません。',
  'excerpt.add': '選択した {lines} 行をチャットに追加…',
} satisfies Record<EditorLocaleKey, string>

const es = {
  kind: 'Archivo',
  unavailable: 'La vista previa de archivos no está cargada, así que no se puede mostrar este archivo.',
  'excerpt.add': 'Añadir {lines} líneas al chat…',
} satisfies Record<EditorLocaleKey, string>

const fr = {
  kind: 'Fichier',
  unavailable: 'L’aperçu des fichiers n’est pas chargé, ce fichier ne peut donc pas être affiché.',
  'excerpt.add': 'Ajouter {lines} lignes au chat…',
} satisfies Record<EditorLocaleKey, string>

const de = {
  kind: 'Datei',
  unavailable: 'Die Dateivorschau ist nicht geladen, daher kann diese Datei nicht angezeigt werden.',
  'excerpt.add': '{lines} Zeilen zum Chat hinzufügen…',
} satisfies Record<EditorLocaleKey, string>

const ru = {
  kind: 'Файл',
  unavailable: 'Просмотр файлов не загружен, поэтому этот файл нельзя показать.',
  'excerpt.add': 'Добавить строки ({lines}) в чат…',
} satisfies Record<EditorLocaleKey, string>

const pt = {
  kind: 'Arquivo',
  unavailable: 'A visualização de arquivos não foi carregada, então este arquivo não pode ser exibido.',
  'excerpt.add': 'Adicionar {lines} linhas ao chat…',
} satisfies Record<EditorLocaleKey, string>

/** Every dictionary, as the locale service takes them. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The file tab's own copy. */
    oaEditor: EditorLocaleKey
  }
}
