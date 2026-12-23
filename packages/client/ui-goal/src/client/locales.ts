/** `goal` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'commandInput.aria': '指令输入',
} satisfies Record<string, string>

/** The goal namespace key union. */
export type GoalKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'commandInput.aria': 'Command input',
} satisfies Record<GoalKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'commandInput.aria': 'コマンド入力',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'commandInput.aria': 'Entrada de comando',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'commandInput.aria': 'Entrée de commande',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'commandInput.aria': 'Befehlseingabe',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'commandInput.aria': 'Ввод команды',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'commandInput.aria': 'Entrada de comando',
} satisfies Record<keyof typeof en, string>
