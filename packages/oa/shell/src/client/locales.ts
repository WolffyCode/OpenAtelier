/** `oaShell` namespace dictionaries: what the shell's own overlays say. */

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'toast.undo': '撤销',
  'toast.close': '关掉提示',
  'confirm.cancel': '取消',
} satisfies Record<string, string>

/** The shell's copy keys. */
export type ShellLocaleKey = keyof typeof zh

/** English dictionary. */
export const en = {
  'toast.undo': 'Undo',
  'toast.close': 'Dismiss',
  'confirm.cancel': 'Cancel',
} satisfies Record<ShellLocaleKey, string>

/** Japanese dictionary. */
export const ja = {
  'toast.undo': '元に戻す',
  'toast.close': '閉じる',
  'confirm.cancel': 'キャンセル',
} satisfies Record<ShellLocaleKey, string>

/** Spanish dictionary. */
export const es = {
  'toast.undo': 'Deshacer',
  'toast.close': 'Cerrar',
  'confirm.cancel': 'Cancelar',
} satisfies Record<ShellLocaleKey, string>

/** French dictionary. */
export const fr = {
  'toast.undo': 'Annuler',
  'toast.close': 'Fermer',
  'confirm.cancel': 'Annuler',
} satisfies Record<ShellLocaleKey, string>

/** German dictionary. */
export const de = {
  'toast.undo': 'Rückgängig',
  'toast.close': 'Schließen',
  'confirm.cancel': 'Abbrechen',
} satisfies Record<ShellLocaleKey, string>

/** Russian dictionary. */
export const ru = {
  'toast.undo': 'Отменить',
  'toast.close': 'Закрыть',
  'confirm.cancel': 'Отмена',
} satisfies Record<ShellLocaleKey, string>

/** Portuguese dictionary. */
export const pt = {
  'toast.undo': 'Desfazer',
  'toast.close': 'Fechar',
  'confirm.cancel': 'Cancelar',
} satisfies Record<ShellLocaleKey, string>

/** All dictionaries, registered under `oaShell`. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }
