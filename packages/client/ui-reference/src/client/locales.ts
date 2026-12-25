/** `reference` dictionaries for the `@` source and inline file navigation. */

import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Dictionary namespace owned by this plugin. */
export const NS = 'reference'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'menu.addToChat': '添加到对话',
  'menu.addToChatChoose': '添加到对话…',
  'menu.addToChatFailed': '无法添加文件，请返回对话后重试',
  'drop.reference': '引用此对话',
  'drop.referenceFailed': '无法引用此对话，请重试',
  'section.files': '文件与文件夹',
  'crumb.root': '工作区',
  'fileOpen.title': '无法打开文件',
  'fileOpen.failed': '无法打开“{path}”，请重试或关闭此提示',
  'fileOpen.close': '关闭',
  'fileOpen.retry': '重试',
} satisfies Record<string, string>

/** The reference namespace key union. */
export type ReferenceKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Reference menu and per-file navigation feedback. */
    reference: ReferenceKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'menu.addToChat': 'Add to chat',
  'menu.addToChatChoose': 'Add to chat…',
  'menu.addToChatFailed': 'Couldn’t add file. Return to the chat and try again.',
  'drop.reference': 'Reference this session',
  'drop.referenceFailed': 'Couldn’t reference this session. Try again.',
  'section.files': 'Files & folders',
  'crumb.root': 'Workspace',
  'fileOpen.title': 'Couldn’t open file',
  'fileOpen.failed': 'Couldn’t open “{path}”. Try again or close this message.',
  'fileOpen.close': 'Close',
  'fileOpen.retry': 'Retry',
} satisfies Record<ReferenceKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'menu.addToChat': 'チャットに追加',
  'menu.addToChatChoose': 'チャットに追加…',
  'menu.addToChatFailed': 'ファイルを追加できませんでした。チャットに戻って再試行してください。',
  'drop.reference': 'このセッションを参照',
  'drop.referenceFailed': 'このセッションを参照できませんでした。再試行してください。',
  'section.files': 'ファイルとフォルダ',
  'crumb.root': 'ワークスペース',
  'fileOpen.title': 'ファイルを開けませんでした',
  'fileOpen.failed': '「{path}」を開けませんでした。再試行するか、このメッセージを閉じてください。',
  'fileOpen.close': '閉じる',
  'fileOpen.retry': '再試行',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'menu.addToChat': 'Añadir al chat',
  'menu.addToChatChoose': 'Añadir al chat…',
  'menu.addToChatFailed': 'No se pudo añadir el archivo. Vuelve al chat e inténtalo de nuevo.',
  'drop.reference': 'Referenciar esta sesión',
  'drop.referenceFailed': 'No se pudo referenciar esta sesión. Inténtalo de nuevo.',
  'section.files': 'Archivos y carpetas',
  'crumb.root': 'Espacio de trabajo',
  'fileOpen.title': 'No se pudo abrir el archivo',
  'fileOpen.failed': 'No se pudo abrir "{path}". Inténtalo de nuevo o cierra este mensaje.',
  'fileOpen.close': 'Cerrar',
  'fileOpen.retry': 'Reintentar',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'menu.addToChat': 'Ajouter au chat',
  'menu.addToChatChoose': 'Ajouter au chat…',
  'menu.addToChatFailed': 'Impossible d’ajouter le fichier. Revenez au chat et réessayez.',
  'drop.reference': 'Référencer cette séance',
  'drop.referenceFailed': 'Impossible de référencer cette séance. Réessayez.',
  'section.files': 'Fichiers et dossiers',
  'crumb.root': 'Espace de travail',
  'fileOpen.title': "Impossible d'ouvrir le fichier",
  'fileOpen.failed': "Impossible d'ouvrir \"{path}\". Réessayez ou fermez ce message.",
  'fileOpen.close': 'Fermer',
  'fileOpen.retry': 'Réessayer',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'menu.addToChat': 'Zum Chat hinzufügen',
  'menu.addToChatChoose': 'Zum Chat hinzufügen…',
  'menu.addToChatFailed': 'Datei konnte nicht hinzugefügt werden. Kehren Sie zum Chat zurück und versuchen Sie es erneut.',
  'drop.reference': 'Diese Sitzung referenzieren',
  'drop.referenceFailed': 'Diese Sitzung konnte nicht referenziert werden. Versuchen Sie es erneut.',
  'section.files': 'Dateien und Ordner',
  'crumb.root': 'Arbeitsbereich',
  'fileOpen.title': 'Datei konnte nicht geöffnet werden',
  'fileOpen.failed': '„{path}“ konnte nicht geöffnet werden. Versuchen Sie es erneut oder schließen Sie diese Nachricht.',
  'fileOpen.close': 'Schließen',
  'fileOpen.retry': 'Erneut versuchen',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'menu.addToChat': 'Добавить в чат',
  'menu.addToChatChoose': 'Добавить в чат…',
  'menu.addToChatFailed': 'Не удалось добавить файл. Вернитесь в чат и повторите попытку.',
  'drop.reference': 'Сослаться на эту сессию',
  'drop.referenceFailed': 'Не удалось сослаться на эту сессию. Повторите попытку.',
  'section.files': 'Файлы и папки',
  'crumb.root': 'Рабочая область',
  'fileOpen.title': 'Не удалось открыть файл',
  'fileOpen.failed': 'Не удалось открыть «{path}». Попробуйте еще раз или закройте это сообщение.',
  'fileOpen.close': 'Закрыть',
  'fileOpen.retry': 'Повторить',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'menu.addToChat': 'Adicionar ao chat',
  'menu.addToChatChoose': 'Adicionar ao chat…',
  'menu.addToChatFailed': 'Não foi possível adicionar o arquivo. Volte ao chat e tente novamente.',
  'drop.reference': 'Referenciar esta sessão',
  'drop.referenceFailed': 'Não foi possível referenciar esta sessão. Tente novamente.',
  'section.files': 'Arquivos e pastas',
  'crumb.root': 'Espaço de trabalho',
  'fileOpen.title': 'Não foi possível abrir o arquivo',
  'fileOpen.failed': 'Não foi possível abrir “{path}”. Tente novamente ou feche esta mensagem.',
  'fileOpen.close': 'Fechar',
  'fileOpen.retry': 'Tentar novamente',
} satisfies Record<keyof typeof en, string>
