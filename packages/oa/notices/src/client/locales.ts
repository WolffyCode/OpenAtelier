/** Copy of the notices the application posts itself (S16: the link to the backend), in every language the client ships. */

export const zh = {
  'host.title': '后台',
  'host.lost': '后台断开了',
  'host.retrying': '正在重连',
  'host.nextAttempt': '第 {attempt} 次 · {seconds} 秒后再试',
  'host.unreachable': '连不上后台',
  'host.unreachableFor': '试了 2 分钟',
  'host.retry': '重试',
  'host.restart': '重启后台',
  'host.back': '重新连上了',
  'host.listed': '后台断开',
  'outside.body': '{event}：{summary}',
}

/** Keys of the `oaNotices` namespace. */
export type NoticesLocaleKey = keyof typeof zh

/** The namespace of the notices the application posts itself. */
export const NOTICES_LOCALE = 'oaNotices'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The notices the application posts itself. */
    oaNotices: NoticesLocaleKey
  }
}

export const en = {
  'host.title': 'Backend',
  'host.lost': 'Backend disconnected',
  'host.retrying': 'Reconnecting',
  'host.nextAttempt': 'Attempt {attempt} · next in {seconds}s',
  'host.unreachable': 'Can’t reach the backend',
  'host.unreachableFor': 'Tried for 2 minutes',
  'host.retry': 'Retry',
  'host.restart': 'Restart backend',
  'host.back': 'Reconnected',
  'host.listed': 'Backend disconnected',
  'outside.body': '{event}: {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const ja = {
  'host.title': 'バックエンド',
  'host.lost': 'バックエンドが切断されました',
  'host.retrying': '再接続中',
  'host.nextAttempt': '{attempt} 回目 · {seconds} 秒後に再試行',
  'host.unreachable': 'バックエンドに接続できません',
  'host.unreachableFor': '2 分間試しました',
  'host.retry': '再試行',
  'host.restart': 'バックエンドを再起動',
  'host.back': '再接続しました',
  'host.listed': 'バックエンドの切断',
  'outside.body': '{event}：{summary}',
} satisfies Record<NoticesLocaleKey, string>

export const es = {
  'host.title': 'Servidor',
  'host.lost': 'Se perdió la conexión con el servidor',
  'host.retrying': 'Reconectando',
  'host.nextAttempt': 'Intento {attempt} · siguiente en {seconds} s',
  'host.unreachable': 'No se puede conectar con el servidor',
  'host.unreachableFor': 'Se intentó durante 2 minutos',
  'host.retry': 'Reintentar',
  'host.restart': 'Reiniciar servidor',
  'host.back': 'Conexión recuperada',
  'host.listed': 'Servidor desconectado',
  'outside.body': '{event}: {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const fr = {
  'host.title': 'Serveur',
  'host.lost': 'Serveur déconnecté',
  'host.retrying': 'Reconnexion',
  'host.nextAttempt': 'Essai {attempt} · prochain dans {seconds} s',
  'host.unreachable': 'Impossible de joindre le serveur',
  'host.unreachableFor': 'Essayé pendant 2 minutes',
  'host.retry': 'Réessayer',
  'host.restart': 'Redémarrer le serveur',
  'host.back': 'Reconnecté',
  'host.listed': 'Serveur déconnecté',
  'outside.body': '{event} : {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const de = {
  'host.title': 'Backend',
  'host.lost': 'Backend getrennt',
  'host.retrying': 'Verbindung wird wiederhergestellt',
  'host.nextAttempt': 'Versuch {attempt} · nächster in {seconds} s',
  'host.unreachable': 'Backend nicht erreichbar',
  'host.unreachableFor': '2 Minuten lang versucht',
  'host.retry': 'Erneut versuchen',
  'host.restart': 'Backend neu starten',
  'host.back': 'Wieder verbunden',
  'host.listed': 'Backend getrennt',
  'outside.body': '{event}: {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const ru = {
  'host.title': 'Сервер',
  'host.lost': 'Связь с сервером потеряна',
  'host.retrying': 'Переподключение',
  'host.nextAttempt': 'Попытка {attempt} · следующая через {seconds} с',
  'host.unreachable': 'Не удаётся связаться с сервером',
  'host.unreachableFor': 'Пробовали 2 минуты',
  'host.retry': 'Повторить',
  'host.restart': 'Перезапустить сервер',
  'host.back': 'Соединение восстановлено',
  'host.listed': 'Сервер отключён',
  'outside.body': '{event}: {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const pt = {
  'host.title': 'Servidor',
  'host.lost': 'Conexão com o servidor perdida',
  'host.retrying': 'Reconectando',
  'host.nextAttempt': 'Tentativa {attempt} · próxima em {seconds} s',
  'host.unreachable': 'Não é possível alcançar o servidor',
  'host.unreachableFor': 'Tentou por 2 minutos',
  'host.retry': 'Tentar de novo',
  'host.restart': 'Reiniciar servidor',
  'host.back': 'Reconectado',
  'host.listed': 'Servidor desligado',
  'outside.body': '{event}: {summary}',
} satisfies Record<NoticesLocaleKey, string>

export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }
