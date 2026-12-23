/** `approval` namespace dictionaries. */

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'choices.aria': '怎么允许',
  'document.open': '放大看',
  'document.close': '关闭',
  cancel: '取消',
  waiting: '等待审批',
  more: '还有 {count} 个',
  'detail.aria': '审批详情',
  'caution.unread': '先看完上面的提醒，才能允许',
  escalation: '工具 {toolName} 请求越权执行',
  reject: '拒绝',
  allow: '允许',
  allowOnce: '允许一次',
  rememberChoice: '记住我的选择',
  rememberChoiceForApp: '记住对此应用的选择',
  'diff.collapseAria': '收起差异',
  'diff.expandAria': '展开其余 {count} 行差异',
  'diff.expandRest': '… 其余 {count} 行',
} satisfies Record<string, string>

/** Approval dictionary key union. */
export type ApprovalKey = keyof typeof zh

/** English dictionary, checked against the Chinese key set. */
export const en = {
  'choices.aria': 'Ways to allow',
  'document.open': 'Enlarge',
  'document.close': 'Close',
  cancel: 'Cancel',
  waiting: 'Waiting for approval',
  more: '{count} more',
  'detail.aria': 'Approval details',
  'caution.unread': 'Read the warning above to its end first',
  escalation: 'Tool {toolName} requests privileged execution',
  reject: 'Reject',
  allow: 'Allow',
  allowOnce: 'Allow once',
  rememberChoice: 'Remember my choice',
  rememberChoiceForApp: 'Remember my choice for this app',
  'diff.collapseAria': 'Collapse diff',
  'diff.expandAria': 'Expand {count} more diff lines',
  'diff.expandRest': '… {count} more lines',
} satisfies Record<ApprovalKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'choices.aria': '許可の範囲',
  'document.open': '拡大',
  'document.close': '閉じる',
  cancel: 'キャンセル',
  'waiting': '承認待ち',
  'more': 'ほか {count} 件',
  'detail.aria': '承認の詳細',
  'caution.unread': '先に上の注意を最後まで読んでください',
  'escalation': 'ツール {toolName} が特権実行を要求しています',
  'reject': '拒否',
  'allow': '許可',
  'allowOnce': '1 回だけ許可',
  'rememberChoice': '選択を記憶する',
  'rememberChoiceForApp': 'このアプリの選択を記憶する',
  'diff.collapseAria': '差分を折りたたむ',
  'diff.expandAria': '差分の残り{count}行を表示',
  'diff.expandRest': '… 残り{count}行',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'choices.aria': 'Formas de permitir',
  'document.open': 'Ampliar',
  'document.close': 'Cerrar',
  cancel: 'Cancelar',
  waiting: 'Esperando aprobación',
  more: '{count} más',
  'detail.aria': 'Detalles de aprobación',
  'caution.unread': 'Primero lee hasta el final el aviso de arriba',
  escalation: 'La herramienta {toolName} solicita ejecución privilegiada',
  reject: 'Rechazar',
  allow: 'Permitir',
  allowOnce: 'permitir una vez',
  rememberChoice: 'Recordar mi elección',
  rememberChoiceForApp: 'Recordar mi elección para esta aplicación',
  'diff.collapseAria': 'Contraer diferencia',
  'diff.expandAria': 'Expanda {count} más líneas diferenciales',
  'diff.expandRest': '… {count} más líneas',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'choices.aria': 'Façons d\'autoriser',
  'document.open': 'Agrandir',
  'document.close': 'Fermer',
  cancel: 'Annuler',
  waiting: "En attente d'approbation",
  more: '{count} de plus',
  'detail.aria': "Détails de l'approbation",
  'caution.unread': 'Lisez d’abord l’avertissement ci-dessus jusqu’au bout',
  escalation: "L'outil {toolName} demande une exécution privilégiée",
  reject: 'Rejeter',
  allow: 'Autoriser',
  allowOnce: 'Autoriser une fois',
  rememberChoice: 'Mémoriser mon choix',
  rememberChoiceForApp: 'Mémoriser mon choix pour cette application',
  'diff.collapseAria': 'Réduire la différence',
  'diff.expandAria': 'Développez {count} plus de lignes de différence',
  'diff.expandRest': '… {count} plus de lignes',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'choices.aria': 'Arten der Erlaubnis',
  'document.open': 'Vergrößern',
  'document.close': 'Schließen',
  cancel: 'Abbrechen',
  waiting: 'Warten auf Genehmigung',
  more: '{count} weitere',
  'detail.aria': 'Einzelheiten zur Genehmigung',
  'caution.unread': 'Lies zuerst den Hinweis oben bis zum Ende',
  escalation: 'Tool {toolName} fordert privilegierte Ausführung an',
  reject: 'Ablehnen',
  allow: 'Erlauben',
  allowOnce: 'Einmal zulassen',
  rememberChoice: 'Meine Auswahl merken',
  rememberChoiceForApp: 'Meine Auswahl für diese App merken',
  'diff.collapseAria': 'Differenz ausblenden',
  'diff.expandAria': 'Erweitern Sie {count} um weitere Diff-Linien',
  'diff.expandRest': '… {count} weitere Zeilen',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'choices.aria': 'Как разрешить',
  'document.open': 'Увеличить',
  'document.close': 'Закрыть',
  cancel: 'Отмена',
  waiting: 'Ожидание одобрения',
  more: 'Ещё {count}',
  'detail.aria': 'Детали утверждения',
  'caution.unread': 'Сначала прочитайте предупреждение выше до конца',
  escalation: 'Инструмент {toolName} запрашивает привилегированное выполнение',
  reject: 'Отклонить',
  allow: 'Разрешить',
  allowOnce: 'Разрешить один раз',
  rememberChoice: 'Запомнить мой выбор',
  rememberChoiceForApp: 'Запомнить мой выбор для этого приложения',
  'diff.collapseAria': 'Свернуть разницу',
  'diff.expandAria': 'Разверните {count} больше строк различий',
  'diff.expandRest': '… {count} еще строки',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'choices.aria': 'Formas de permitir',
  'document.open': 'Ampliar',
  'document.close': 'Fechar',
  cancel: 'Cancelar',
  waiting: 'Aguardando aprovação',
  more: 'Mais {count}',
  'detail.aria': 'Detalhes de aprovação',
  'caution.unread': 'Primeiro leia o aviso acima até o fim',
  escalation: 'A ferramenta {toolName} solicita execução privilegiada',
  reject: 'Rejeitar',
  allow: 'Permitir',
  allowOnce: 'Permitir uma vez',
  rememberChoice: 'Lembrar minha escolha',
  rememberChoiceForApp: 'Lembrar minha escolha para este aplicativo',
  'diff.collapseAria': 'Recolher diferença',
  'diff.expandAria': 'Expanda mais {count} linhas de diferenças',
  'diff.expandRest': '… mais {count} linhas',
} satisfies Record<keyof typeof en, string>
