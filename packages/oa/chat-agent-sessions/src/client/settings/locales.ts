/** Copy of settings that wait for the next turn. */
const zh = {
  'goal.paused': '目标已暂停，因为你改了设置',
  'goal.pausedDetail': '先发一条普通消息，再用 /goal resume 接着做',
  'mode.waits': '这一轮仍按原来的档，下一轮生效',
  'mode.stopTurn': '停下这一轮',
}

const en: Record<keyof typeof zh, string> = {
  'goal.paused': 'The goal is paused because you changed a setting',
  'goal.pausedDetail': 'Send an ordinary message, then go on with /goal resume',
  'mode.waits': 'This turn goes on in the mode before. The change holds from the next one',
  'mode.stopTurn': 'Stop this turn',
}

const ja: Record<keyof typeof zh, string> = {
  'goal.paused': '設定を変えたため、目標を一時停止しました',
  'goal.pausedDetail': '普通のメッセージを送ってから /goal resume で再開してください',
  'mode.waits': 'このターンは前のモードのまま続きます。変更は次のターンからです',
  'mode.stopTurn': 'このターンを止める',
}

const es: Record<keyof typeof zh, string> = {
  'goal.paused': 'El objetivo está en pausa porque cambiaste un ajuste',
  'goal.pausedDetail': 'Envía un mensaje normal y sigue con /goal resume',
  'mode.waits': 'Este turno sigue en el modo anterior. El cambio vale desde el siguiente',
  'mode.stopTurn': 'Detener este turno',
}

const fr: Record<keyof typeof zh, string> = {
  'goal.paused': 'L’objectif est en pause parce que vous avez changé un réglage',
  'goal.pausedDetail': 'Envoyez un message ordinaire, puis reprenez avec /goal resume',
  'mode.waits': 'Ce tour continue dans le mode précédent. Le changement vaut dès le suivant',
  'mode.stopTurn': 'Arrêter ce tour',
}

const de: Record<keyof typeof zh, string> = {
  'goal.paused': 'Das Ziel pausiert, weil du eine Einstellung geändert hast',
  'goal.pausedDetail': 'Sende eine normale Nachricht und mach dann mit /goal resume weiter',
  'mode.waits': 'Diese Runde läuft im bisherigen Modus weiter. Die Änderung gilt ab der nächsten',
  'mode.stopTurn': 'Diese Runde anhalten',
}

const ru: Record<keyof typeof zh, string> = {
  'goal.paused': 'Цель приостановлена, потому что вы изменили настройку',
  'goal.pausedDetail': 'Отправьте обычное сообщение, затем продолжите командой /goal resume',
  'mode.waits': 'Этот ход идёт в прежнем режиме. Изменение действует со следующего',
  'mode.stopTurn': 'Остановить этот ход',
}

const pt: Record<keyof typeof zh, string> = {
  'goal.paused': 'O objetivo está pausado porque você mudou uma configuração',
  'goal.pausedDetail': 'Envie uma mensagem comum e continue com /goal resume',
  'mode.waits': 'Este turno continua no modo anterior. A mudança vale a partir do próximo',
  'mode.stopTurn': 'Parar este turno',
}

/** A part of the dictionaries of this package. */
export const settingsDictionaries = { zh, en, ja, es, fr, de, ru, pt }
