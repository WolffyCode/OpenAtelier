/** Copy of the General page, in every language the client ships. */

/** Simplified Chinese: the key-set source of truth. */
export const zh = {
  'language': '界面语言',
  'language.system': '跟随系统',
  'keepAwake': '任务在跑时不让电脑休眠',
  'keepAwake.about': '屏幕照样会关，合上盖子还是会睡',
  'keepAwake.aboutHost': '管的是后台那台电脑。屏幕照样会关，合上盖子还是会睡',
  'keepAwake.unavailable': '后台那台电脑的系统做不到',
  'openAtLogin': '开机时自动启动',
  'openAtLogin.noWindow': '不弹窗口，在菜单栏里等着',
  'openAtLogin.window': '会打开窗口',
  'openAtLogin.needsApproval': 'Mac 还没放行',
  'openAtLogin.allow': '去打开',
  'openAtLogin.unavailable': '装好的软件才能登记',
  'keepsRunning': '关掉窗口后继续在后台运行',
  'keepsRunning.hides': '从菜单栏图标再打开，退出也在那里',
  'keepsRunning.quits': '关掉窗口就退出，在跑的任务会停',
  'desktopOnly': '桌面版才有',
  'unavailable': '用不了',
  'on': '开',
  'off': '关',
  'restore': '恢复默认：{value}',
  'failed': '没存上，还是原来的。',
  'failed.retry': '再试一次',
  'offline': '后台没连上，先不能改',
  'offline.about': '正在重连，连上就能改',
} satisfies Record<string, string>

/** Keys of the `oaGeneral` namespace. */
export type GeneralLocaleKey = keyof typeof zh

/** English. */
const en: Record<GeneralLocaleKey, string> = {
  'language': 'Language',
  'language.system': 'Follow the system',
  'keepAwake': 'Keep the computer awake while tasks run',
  'keepAwake.about': 'The screen still turns off; closing the lid still sleeps',
  'keepAwake.aboutHost': 'This is the computer the backend runs on. Its screen still turns off; closing the lid still sleeps',
  'keepAwake.unavailable': 'The computer the backend runs on cannot do this',
  'openAtLogin': 'Open at login',
  'openAtLogin.noWindow': 'No window; it waits in the menu bar',
  'openAtLogin.window': 'Opens a window',
  'openAtLogin.needsApproval': 'macOS has not allowed it yet',
  'openAtLogin.allow': 'Allow',
  'openAtLogin.unavailable': 'Only an installed application can be registered',
  'keepsRunning': 'Keep running after the window closes',
  'keepsRunning.hides': 'Reopen or quit from the menu bar icon',
  'keepsRunning.quits': 'Closing the window quits, and running tasks stop',
  'desktopOnly': 'Desktop app only',
  'unavailable': 'Not available',
  'on': 'On',
  'off': 'Off',
  'restore': 'Restore default: {value}',
  'failed': 'Not saved. The previous setting still applies.',
  'failed.retry': 'Try again',
  'offline': 'The backend is not connected, so nothing can be changed',
  'offline.about': 'Reconnecting; you can change settings once it is back',
}

/** Japanese. */
const ja: Record<GeneralLocaleKey, string> = {
  'language': '表示言語',
  'language.system': 'システムに合わせる',
  'keepAwake': 'タスクの実行中はスリープさせない',
  'keepAwake.about': '画面は消えます。ふたを閉じるとスリープします',
  'keepAwake.aboutHost': 'バックエンドが動くコンピューターの設定です。画面は消え、ふたを閉じるとスリープします',
  'keepAwake.unavailable': 'バックエンドのコンピューターでは使えません',
  'openAtLogin': 'ログイン時に起動',
  'openAtLogin.noWindow': 'ウインドウは開かず、メニューバーで待機します',
  'openAtLogin.window': 'ウインドウを開きます',
  'openAtLogin.needsApproval': 'macOS でまだ許可されていません',
  'openAtLogin.allow': '許可する',
  'openAtLogin.unavailable': 'インストールしたアプリだけが登録できます',
  'keepsRunning': 'ウインドウを閉じても実行を続ける',
  'keepsRunning.hides': 'メニューバーのアイコンから再表示や終了ができます',
  'keepsRunning.quits': 'ウインドウを閉じると終了し、実行中のタスクは止まります',
  'desktopOnly': 'デスクトップ版のみ',
  'unavailable': '使えません',
  'on': 'オン',
  'off': 'オフ',
  'restore': 'デフォルトに戻す：{value}',
  'failed': '保存できませんでした。元の設定のままです。',
  'failed.retry': '再試行',
  'offline': 'バックエンドに接続していないため変更できません',
  'offline.about': '再接続しています。つながると変更できます',
}

/** Spanish. */
const es: Record<GeneralLocaleKey, string> = {
  'language': 'Idioma',
  'language.system': 'Seguir el sistema',
  'keepAwake': 'No suspender el equipo mientras haya tareas en curso',
  'keepAwake.about': 'La pantalla se apaga igual; al cerrar la tapa se suspende',
  'keepAwake.aboutHost': 'Se aplica al equipo del servicio. La pantalla se apaga igual; al cerrar la tapa se suspende',
  'keepAwake.unavailable': 'El equipo del servicio no puede hacerlo',
  'openAtLogin': 'Abrir al iniciar sesión',
  'openAtLogin.noWindow': 'Sin ventana; espera en la barra de menús',
  'openAtLogin.window': 'Abre una ventana',
  'openAtLogin.needsApproval': 'macOS aún no lo ha permitido',
  'openAtLogin.allow': 'Permitir',
  'openAtLogin.unavailable': 'Solo se puede registrar una aplicación instalada',
  'keepsRunning': 'Seguir en segundo plano al cerrar la ventana',
  'keepsRunning.hides': 'Vuelve a abrirla o sal desde el icono de la barra de menús',
  'keepsRunning.quits': 'Al cerrar la ventana se sale y se detienen las tareas en curso',
  'desktopOnly': 'Solo en la aplicación de escritorio',
  'unavailable': 'No disponible',
  'on': 'Activado',
  'off': 'Desactivado',
  'restore': 'Restaurar: {value}',
  'failed': 'No se guardó. Sigue el ajuste anterior.',
  'failed.retry': 'Reintentar',
  'offline': 'El servicio no está conectado; no se puede cambiar nada',
  'offline.about': 'Reconectando; podrás cambiarlo cuando vuelva',
}

/** French. */
const fr: Record<GeneralLocaleKey, string> = {
  'language': 'Langue',
  'language.system': 'Suivre le système',
  'keepAwake': 'Empêcher la mise en veille pendant les tâches',
  'keepAwake.about': "L'écran s'éteint quand même ; fermer le capot met en veille",
  'keepAwake.aboutHost': "Concerne l'ordinateur du service. L'écran s'éteint quand même ; fermer le capot met en veille",
  'keepAwake.unavailable': "L'ordinateur du service ne le permet pas",
  'openAtLogin': 'Ouvrir à la connexion',
  'openAtLogin.noWindow': 'Sans fenêtre ; elle attend dans la barre des menus',
  'openAtLogin.window': 'Ouvre une fenêtre',
  'openAtLogin.needsApproval': "macOS ne l'a pas encore autorisé",
  'openAtLogin.allow': 'Autoriser',
  'openAtLogin.unavailable': 'Seule une application installée peut être enregistrée',
  'keepsRunning': 'Continuer en arrière-plan après la fermeture',
  'keepsRunning.hides': "Rouvrez ou quittez depuis l'icône de la barre des menus",
  'keepsRunning.quits': 'Fermer la fenêtre quitte et arrête les tâches en cours',
  'desktopOnly': 'Application de bureau uniquement',
  'unavailable': 'Indisponible',
  'on': 'Activé',
  'off': 'Désactivé',
  'restore': 'Rétablir : {value}',
  'failed': "Non enregistré. L'ancien réglage reste actif.",
  'failed.retry': 'Réessayer',
  'offline': "Le service n'est pas connecté ; rien ne peut être modifié",
  'offline.about': 'Reconnexion en cours ; vous pourrez modifier ensuite',
}

/** German. */
const de: Record<GeneralLocaleKey, string> = {
  'language': 'Sprache',
  'language.system': 'Wie im System',
  'keepAwake': 'Ruhezustand verhindern, solange Aufgaben laufen',
  'keepAwake.about': 'Der Bildschirm geht trotzdem aus; beim Zuklappen schläft er',
  'keepAwake.aboutHost': 'Gilt für den Computer des Dienstes. Der Bildschirm geht trotzdem aus; beim Zuklappen schläft er',
  'keepAwake.unavailable': 'Der Computer des Dienstes kann das nicht',
  'openAtLogin': 'Bei der Anmeldung öffnen',
  'openAtLogin.noWindow': 'Ohne Fenster; wartet in der Menüleiste',
  'openAtLogin.window': 'Öffnet ein Fenster',
  'openAtLogin.needsApproval': 'macOS hat es noch nicht erlaubt',
  'openAtLogin.allow': 'Erlauben',
  'openAtLogin.unavailable': 'Nur eine installierte App kann eingetragen werden',
  'keepsRunning': 'Nach dem Schließen des Fensters weiterlaufen',
  'keepsRunning.hides': 'Über das Symbol in der Menüleiste öffnen oder beenden',
  'keepsRunning.quits': 'Das Schließen beendet die App und laufende Aufgaben',
  'desktopOnly': 'Nur in der Desktop-App',
  'unavailable': 'Nicht verfügbar',
  'on': 'Ein',
  'off': 'Aus',
  'restore': 'Zurücksetzen: {value}',
  'failed': 'Nicht gespeichert. Die bisherige Einstellung gilt.',
  'failed.retry': 'Erneut versuchen',
  'offline': 'Der Dienst ist nicht verbunden; nichts kann geändert werden',
  'offline.about': 'Verbindung wird wiederhergestellt; danach sind Änderungen möglich',
}

/** Russian. */
const ru: Record<GeneralLocaleKey, string> = {
  'language': 'Язык',
  'language.system': 'Как в системе',
  'keepAwake': 'Не усыплять компьютер, пока идут задачи',
  'keepAwake.about': 'Экран всё равно гаснет; при закрытии крышки компьютер засыпает',
  'keepAwake.aboutHost': 'Относится к компьютеру службы. Экран всё равно гаснет; при закрытии крышки он засыпает',
  'keepAwake.unavailable': 'Компьютер службы этого не умеет',
  'openAtLogin': 'Открывать при входе',
  'openAtLogin.noWindow': 'Без окна; ждёт в строке меню',
  'openAtLogin.window': 'Открывает окно',
  'openAtLogin.needsApproval': 'macOS ещё не разрешила',
  'openAtLogin.allow': 'Разрешить',
  'openAtLogin.unavailable': 'Зарегистрировать можно только установленное приложение',
  'keepsRunning': 'Продолжать работу после закрытия окна',
  'keepsRunning.hides': 'Открыть снова или выйти можно из значка в строке меню',
  'keepsRunning.quits': 'Закрытие окна завершает приложение и текущие задачи',
  'desktopOnly': 'Только в приложении для компьютера',
  'unavailable': 'Недоступно',
  'on': 'Вкл.',
  'off': 'Выкл.',
  'restore': 'Восстановить: {value}',
  'failed': 'Не сохранено. Действует прежняя настройка.',
  'failed.retry': 'Повторить',
  'offline': 'Служба не подключена, изменить ничего нельзя',
  'offline.about': 'Идёт переподключение; потом настройки можно будет менять',
}

/** Portuguese. */
const pt: Record<GeneralLocaleKey, string> = {
  'language': 'Idioma',
  'language.system': 'Seguir o sistema',
  'keepAwake': 'Não suspender o computador com tarefas em andamento',
  'keepAwake.about': 'A tela ainda se apaga; fechar a tampa suspende',
  'keepAwake.aboutHost': 'Vale para o computador do serviço. A tela ainda se apaga; fechar a tampa suspende',
  'keepAwake.unavailable': 'O computador do serviço não consegue fazer isso',
  'openAtLogin': 'Abrir ao iniciar sessão',
  'openAtLogin.noWindow': 'Sem janela; espera na barra de menus',
  'openAtLogin.window': 'Abre uma janela',
  'openAtLogin.needsApproval': 'O macOS ainda não permitiu',
  'openAtLogin.allow': 'Permitir',
  'openAtLogin.unavailable': 'Só um aplicativo instalado pode ser registrado',
  'keepsRunning': 'Continuar em segundo plano ao fechar a janela',
  'keepsRunning.hides': 'Reabra ou saia pelo ícone da barra de menus',
  'keepsRunning.quits': 'Fechar a janela encerra o aplicativo e as tarefas em andamento',
  'desktopOnly': 'Só no aplicativo para computador',
  'unavailable': 'Indisponível',
  'on': 'Ligado',
  'off': 'Desligado',
  'restore': 'Restaurar: {value}',
  'failed': 'Não foi salvo. A configuração anterior continua.',
  'failed.retry': 'Tentar de novo',
  'offline': 'O serviço não está conectado; nada pode ser alterado',
  'offline.about': 'Reconectando; depois disso será possível alterar',
}

/** The locale namespace. */
export const GENERAL_LOCALE = 'oaGeneral'

/** The copy per language. */
export const dictionaries = { zh, en, ja, es, fr, de, ru, pt }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Copy of the General page of the settings. */
    oaGeneral: GeneralLocaleKey
  }
}
