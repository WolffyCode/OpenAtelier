/**
 * `oaTerminal` namespace dictionaries: what a terminal tab says. The Chinese and English words are the DSH terminal's;
 * the other six languages follow DSH's dictionaries, with the sentences DSH had wrong in Spanish, French and German
 * corrected, and the words of the refusals and of the running chip, which are this package's own, added.
 * @module
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaTerminal: keyof typeof zh
  }
}

/** The words of the terminal status line, the missing terminal and the refusals; the key-set source of truth. */
const statusWords = {
  kind: '终端',
  new: '新建终端',
  loading: '正在读取终端环境…',
  creating: '正在启动…',
  connecting: '正在连接…',
  disconnected: '连接已断开。',
  reconnect: '重新连接',
  readonly: '此页面当前只读。',
  control: '接管输入',
  closed: '终端已关闭。',
  exited: '进程已退出（{code}）',
  failed: '终端错误：{message}',
  unavailable: '不可用',
  retry: '重试',
  missingTerminal: '此终端已不存在，请新建终端。',
  inputFull: '输入缓冲区已满，请重新连接后重试。',
  attachmentEnded: '终端连接已结束，请重新连接。',
  invalidOutput: '终端画面传输异常，请重新连接。',
  terminalLimit: '终端数量已达上限，请关闭不用的终端后重试。已退出的终端也计入数量。',
  'refused.directory': '目录必须是绝对路径：{directory}',
  'refused.shell': '这台电脑上没有装这个 shell：{shell}',
  'refused.card': '画布上没有能放这个终端的卡片',
  'refused.host': '终端目前只能开在这台电脑的卡里',
  running: '{title}',
} satisfies Record<string, string>

/** Simplified Chinese dictionary. */
export const zh = statusWords

/** English dictionary. */
export const en = {
  kind: 'Terminal',
  new: 'New terminal',
  loading: 'Reading terminal environment…',
  creating: 'Starting…',
  connecting: 'Connecting…',
  disconnected: 'Disconnected.',
  reconnect: 'Reconnect',
  readonly: 'This view is read-only.',
  control: 'Take control',
  closed: 'Terminal closed.',
  exited: 'Process exited ({code})',
  failed: 'Terminal error: {message}',
  unavailable: 'Unavailable',
  retry: 'Retry',
  missingTerminal: 'This terminal no longer exists. Open a new terminal.',
  inputFull: 'The input buffer is full. Reconnect and try again.',
  attachmentEnded: 'The terminal connection ended. Reconnect to continue.',
  invalidOutput: 'The terminal screen could not be received. Reconnect to recover it.',
  terminalLimit: 'The terminal limit has been reached. Close unused terminals and try again. Exited terminals also count toward the limit.',
  'refused.directory': 'The directory must be an absolute path: {directory}',
  'refused.shell': 'That shell is not installed on this computer: {shell}',
  'refused.card': 'The canvas has no card to show this terminal in',
  'refused.host': 'A terminal can open only in a card on this computer',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** Japanese dictionary. */
export const ja = {
  kind: 'ターミナル',
  new: '新しいターミナル',
  loading: 'ターミナル環境を読み込み中…',
  creating: '起動中…',
  connecting: '接続中…',
  disconnected: '切断されました。',
  reconnect: '再接続',
  readonly: 'このビューは読み取り専用です。',
  control: '制御を取得',
  closed: 'ターミナルが閉じられました。',
  exited: 'プロセスが終了しました（{code}）',
  failed: 'ターミナルエラー: {message}',
  unavailable: '利用不可',
  retry: '再試行',
  missingTerminal: 'このターミナルはすでに存在しません。新しいターミナルを開いてください。',
  inputFull: '入力バッファがいっぱいです。再接続して再試行してください。',
  attachmentEnded: 'ターミナル接続が終了しました。続行するには再接続してください。',
  invalidOutput: 'ターミナル画面を受信できませんでした。再接続して復元してください。',
  terminalLimit: 'ターミナルの上限に達しました。未使用のターミナルを閉じて再試行してください。終了したターミナルも上限に含まれます。',
  'refused.directory': 'ディレクトリは絶対パスで指定してください：{directory}',
  'refused.shell': 'このシェルはこのコンピュータにインストールされていません：{shell}',
  'refused.card': 'このターミナルを表示できるカードがキャンバスにありません',
  'refused.host': 'ターミナルは今のところこのコンピュータのカードでしか開けません',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** Spanish dictionary. */
export const es = {
  kind: 'Terminal',
  new: 'Nueva terminal',
  loading: 'Leyendo el entorno del terminal…',
  creating: 'Iniciando…',
  connecting: 'Conectando…',
  disconnected: 'Desconectado.',
  reconnect: 'Reconectar',
  readonly: 'Esta vista es de solo lectura.',
  control: 'Tomar el control',
  closed: 'Terminal cerrado.',
  exited: 'Proceso terminado ({code})',
  failed: 'Error de terminal: {message}',
  unavailable: 'No disponible',
  retry: 'Reintentar',
  missingTerminal: 'Esta terminal ya no existe. Abra una nueva terminal.',
  inputFull: 'El búfer de entrada está lleno. Vuelva a conectarse y vuelva a intentarlo.',
  attachmentEnded: 'La conexión del terminal terminó. Vuelva a conectarse para continuar.',
  invalidOutput: 'No se pudo recibir la pantalla del terminal. Vuelva a conectarse para recuperarla.',
  terminalLimit: 'Se ha alcanzado el límite de terminales. Cierre los terminales que no use y vuelva a intentarlo. Los terminales salidos también cuentan para el límite.',
  'refused.directory': 'El directorio debe ser una ruta absoluta: {directory}',
  'refused.shell': 'Ese shell no está instalado en este equipo: {shell}',
  'refused.card': 'El lienzo no tiene ninguna tarjeta en la que mostrar este terminal',
  'refused.host': 'Un terminal solo puede abrirse en una tarjeta de este equipo',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** French dictionary. */
export const fr = {
  kind: 'Terminal',
  new: 'Nouveau terminal',
  loading: 'Lecture de l’environnement du terminal…',
  creating: 'Démarrage…',
  connecting: 'Connexion…',
  disconnected: 'Déconnecté.',
  reconnect: 'Reconnecter',
  readonly: 'Cette vue est en lecture seule.',
  control: 'Prendre le contrôle',
  closed: 'Terminal fermé.',
  exited: 'Processus terminé ({code})',
  failed: 'Erreur du terminal : {message}',
  unavailable: 'Indisponible',
  retry: 'Réessayer',
  missingTerminal: 'Ce terminal n’existe plus. Ouvrez un nouveau terminal.',
  inputFull: 'Le tampon d’entrée est plein. Reconnectez-vous et réessayez.',
  attachmentEnded: 'La connexion du terminal est terminée. Reconnectez-vous pour continuer.',
  invalidOutput: 'L’écran du terminal n’a pas pu être reçu. Reconnectez-vous pour le récupérer.',
  terminalLimit: 'La limite de terminaux a été atteinte. Fermez les terminaux inutilisés et réessayez. Les terminaux terminés comptent aussi dans la limite.',
  'refused.directory': 'Le répertoire doit être un chemin absolu : {directory}',
  'refused.shell': 'Ce shell n’est pas installé sur cet ordinateur : {shell}',
  'refused.card': 'Le canevas n’a aucune carte où montrer ce terminal',
  'refused.host': 'Un terminal ne peut s’ouvrir que dans une carte de cet ordinateur',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** German dictionary. */
export const de = {
  kind: 'Terminal',
  new: 'Neues Terminal',
  loading: 'Terminalumgebung wird gelesen…',
  creating: 'Wird gestartet…',
  connecting: 'Verbinden…',
  disconnected: 'Nicht verbunden.',
  reconnect: 'Wieder verbinden',
  readonly: 'Diese Ansicht ist schreibgeschützt.',
  control: 'Kontrolle übernehmen',
  closed: 'Terminal geschlossen.',
  exited: 'Prozess beendet ({code})',
  failed: 'Terminalfehler: {message}',
  unavailable: 'Nicht verfügbar',
  retry: 'Erneut versuchen',
  missingTerminal: 'Dieses Terminal existiert nicht mehr. Öffnen Sie ein neues Terminal.',
  inputFull: 'Der Eingabepuffer ist voll. Stellen Sie die Verbindung wieder her und versuchen Sie es erneut.',
  attachmentEnded: 'Die Terminalverbindung wurde beendet. Stellen Sie die Verbindung wieder her, um fortzufahren.',
  invalidOutput: 'Der Terminalbildschirm konnte nicht empfangen werden. Stellen Sie die Verbindung wieder her, um ihn wiederherzustellen.',
  terminalLimit: 'Das Terminal-Limit wurde erreicht. Schließen Sie nicht verwendete Terminals und versuchen Sie es erneut. Auch beendete Terminals werden auf das Limit angerechnet.',
  'refused.directory': 'Das Verzeichnis muss ein absoluter Pfad sein: {directory}',
  'refused.shell': 'Diese Shell ist auf diesem Computer nicht installiert: {shell}',
  'refused.card': 'Die Leinwand hat keine Karte, in der dieses Terminal Platz findet',
  'refused.host': 'Ein Terminal lässt sich vorerst nur in einer Karte auf diesem Computer öffnen',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** Russian dictionary. */
export const ru = {
  kind: 'Терминал',
  new: 'Новый терминал',
  loading: 'Чтение среды терминала…',
  creating: 'Запуск…',
  connecting: 'Подключение…',
  disconnected: 'Соединение разорвано.',
  reconnect: 'Переподключиться',
  readonly: 'Это окно доступно только для чтения.',
  control: 'Взять управление',
  closed: 'Терминал закрыт.',
  exited: 'Процесс завершился ({code})',
  failed: 'Ошибка терминала: {message}',
  unavailable: 'Недоступен',
  retry: 'Повторить',
  missingTerminal: 'Этот терминал больше не существует. Откройте новый терминал.',
  inputFull: 'Буфер ввода заполнен. Переподключитесь и повторите попытку.',
  attachmentEnded: 'Соединение с терминалом завершилось. Переподключитесь, чтобы продолжить.',
  invalidOutput: 'Не удалось получить экран терминала. Переподключитесь, чтобы восстановить его.',
  terminalLimit: 'Достигнут предел количества терминалов. Закройте неиспользуемые терминалы и повторите попытку. Завершённые терминалы тоже учитываются.',
  'refused.directory': 'Каталог должен быть абсолютным путём: {directory}',
  'refused.shell': 'Эта оболочка не установлена на этом компьютере: {shell}',
  'refused.card': 'На холсте нет карточки, где показать этот терминал',
  'refused.host': 'Терминал пока можно открыть только в карточке на этом компьютере',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** Portuguese dictionary. */
export const pt = {
  kind: 'Terminal',
  new: 'Novo terminal',
  loading: 'Lendo o ambiente do terminal…',
  creating: 'Iniciando…',
  connecting: 'Conectando…',
  disconnected: 'Desconectado.',
  reconnect: 'Reconectar',
  readonly: 'Esta visão é somente para leitura.',
  control: 'Assumir o controle',
  closed: 'Terminal fechado.',
  exited: 'Processo encerrado ({code})',
  failed: 'Erro de terminal: {message}',
  unavailable: 'Indisponível',
  retry: 'Tentar novamente',
  missingTerminal: 'Este terminal não existe mais. Abra um novo terminal.',
  inputFull: 'O buffer de entrada está cheio. Reconecte e tente novamente.',
  attachmentEnded: 'A conexão do terminal terminou. Reconecte para continuar.',
  invalidOutput: 'A tela do terminal não pôde ser recebida. Reconecte para recuperá-la.',
  terminalLimit: 'O limite de terminais foi atingido. Feche os terminais não usados e tente novamente. Os terminais encerrados também contam para o limite.',
  'refused.directory': 'O diretório deve ser um caminho absoluto: {directory}',
  'refused.shell': 'Esse shell não está instalado neste computador: {shell}',
  'refused.card': 'A tela não tem cartão onde mostrar este terminal',
  'refused.host': 'Um terminal só pode ser aberto em um cartão deste computador',
  running: '{title}',
} satisfies Record<keyof typeof zh, string>

/** Every dictionary of the namespace. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }

/** A key of the namespace. */
export type TerminalLocaleKey = keyof typeof zh
