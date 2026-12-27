/** Whole notices for a rewind, a manual copy, or an unresolved outcome above the composer. */
export const rewindWords = {
  zh: {
    'rewind.doneMissing': '已回到那条消息之前，原文在输入框里。有 {count} 张图取不回来，要用就重新贴',
    'rewind.doneNothing': '已回到那条消息之前。有 {count} 张图取不回来，要用就重新贴',
    'rewind.copyMissing': '有 {count} 张图取不回来，要用就重新贴',
    'rewind.uncertain': '不确定退了没有，先看看记录',
    'rewind.filesUncertain': '不确定文件退了没有，先看看文件',
    'rewind.confirmed': '已经退了',
    'rewind.restore': '把原话放回输入框',
    'rewind.reload': '重新载入对话',
    'rewind.close': '关闭',
  },
  en: {
    'rewind.doneMissing': 'Rewound to before that message. It’s in the input. Paste the {count} missing images again if needed.',
    'rewind.doneNothing': 'Rewound to before that message. Paste the {count} missing images again if needed.',
    'rewind.copyMissing': 'Paste the {count} missing images again if needed.',
    'rewind.uncertain': 'Rewind not confirmed. Check the conversation history first.',
    'rewind.filesUncertain': 'File rewind not confirmed. Check the files first.',
    'rewind.confirmed': 'Conversation rewound',
    'rewind.restore': 'Put the message back in the input',
    'rewind.reload': 'Reload conversation',
    'rewind.close': 'Close',
  },
  ja: {
    'rewind.doneMissing': 'メッセージの前に戻り、本文を入力欄に戻しました。画像を {count} 枚取得できませんでした。必要なら貼り直してください。',
    'rewind.doneNothing': 'メッセージの前に戻りました。画像を {count} 枚取得できませんでした。必要なら貼り直してください。',
    'rewind.copyMissing': '画像を {count} 枚取得できませんでした。必要なら貼り直してください。',
    'rewind.uncertain': '戻ったか確認できません。まず履歴を確認してください。',
    'rewind.filesUncertain': 'ファイルが戻ったか確認できません。まずファイルを確認してください。',
    'rewind.confirmed': '会話を戻しました',
    'rewind.restore': '元のメッセージを入力欄に戻す',
    'rewind.reload': '会話を再読み込み',
    'rewind.close': '閉じる',
  },
  es: {
    'rewind.doneMissing': 'Se retrocedió y el mensaje está en el cuadro de texto. Imágenes no recuperadas: {count}. Vuelve a pegarlas si las necesitas.',
    'rewind.doneNothing': 'Se volvió a antes del mensaje. Imágenes no recuperadas: {count}. Vuelve a pegarlas si las necesitas.',
    'rewind.copyMissing': 'Imágenes no recuperadas: {count}. Vuelve a pegarlas si las necesitas.',
    'rewind.uncertain': 'No se confirmó el retroceso. Revisa el historial.',
    'rewind.filesUncertain': 'No se confirmó la restauración de los archivos. Revísalos primero.',
    'rewind.confirmed': 'Se retrocedió en la conversación',
    'rewind.restore': 'Devolver el mensaje al cuadro de texto',
    'rewind.reload': 'Recargar conversación',
    'rewind.close': 'Cerrar',
  },
  fr: {
    'rewind.doneMissing': 'Retour effectué. Le message est dans la zone de saisie. Images non récupérées : {count}. Recollez-les si nécessaire.',
    'rewind.doneNothing': 'Retour avant le message. Images non récupérées : {count}. Recollez-les si nécessaire.',
    'rewind.copyMissing': 'Images non récupérées : {count}. Recollez-les si nécessaire.',
    'rewind.uncertain': 'Retour non confirmé. Vérifiez l’historique.',
    'rewind.filesUncertain': 'Restauration non confirmée. Vérifiez les fichiers.',
    'rewind.confirmed': 'Retour effectué',
    'rewind.restore': 'Remettre le message dans la zone de saisie',
    'rewind.reload': 'Recharger la conversation',
    'rewind.close': 'Fermer',
  },
  de: {
    'rewind.doneMissing': 'Zurückgesetzt. Die Nachricht steht in der Eingabe. Fehlende Bilder: {count}. Bei Bedarf erneut einfügen.',
    'rewind.doneNothing': 'Bis vor die Nachricht zurückgesetzt. Fehlende Bilder: {count}. Bei Bedarf erneut einfügen.',
    'rewind.copyMissing': 'Fehlende Bilder: {count}. Bei Bedarf erneut einfügen.',
    'rewind.uncertain': 'Zurücksetzen nicht bestätigt. Prüfe zuerst den Verlauf.',
    'rewind.filesUncertain': 'Zurücksetzen der Dateien nicht bestätigt. Prüfe zuerst die Dateien.',
    'rewind.confirmed': 'Unterhaltung zurückgesetzt',
    'rewind.restore': 'Nachricht wieder in die Eingabe setzen',
    'rewind.reload': 'Unterhaltung neu laden',
    'rewind.close': 'Schließen',
  },
  ru: {
    'rewind.doneMissing': 'Откат выполнен. Текст в поле ввода. Не удалось вернуть изображений: {count}. При необходимости вставьте их снова.',
    'rewind.doneNothing': 'Откат выполнен. Не удалось вернуть изображений: {count}. При необходимости вставьте их снова.',
    'rewind.copyMissing': 'Не удалось вернуть изображений: {count}. При необходимости вставьте их снова.',
    'rewind.uncertain': 'Откат не подтверждён. Проверьте историю.',
    'rewind.filesUncertain': 'Не удалось подтвердить откат файлов. Проверьте файлы.',
    'rewind.confirmed': 'Откат выполнен',
    'rewind.restore': 'Вернуть сообщение в поле ввода',
    'rewind.reload': 'Перезагрузить диалог',
    'rewind.close': 'Закрыть',
  },
  pt: {
    'rewind.doneMissing': 'Conversa revertida. A mensagem está no campo de texto. Imagens não recuperadas: {count}. Cole-as de novo se precisar.',
    'rewind.doneNothing': 'Conversa revertida. Imagens não recuperadas: {count}. Cole-as de novo se precisar.',
    'rewind.copyMissing': 'Imagens não recuperadas: {count}. Cole-as de novo se precisar.',
    'rewind.uncertain': 'Reversão não confirmada. Confira o histórico.',
    'rewind.filesUncertain': 'Reversão dos arquivos não confirmada. Confira os arquivos.',
    'rewind.confirmed': 'Conversa revertida',
    'rewind.restore': 'Repor a mensagem no campo de texto',
    'rewind.reload': 'Recarregar conversa',
    'rewind.close': 'Fechar',
  },
}

type ImageKey = 'rewind.doneMissing' | 'rewind.doneNothing' | 'rewind.copyMissing'
const singular: Record<ImageKey, string> = {
  'rewind.doneMissing': 'Rewound to before that message. It’s in the input. Paste the {count} missing image again if needed.',
  'rewind.doneNothing': 'Rewound to before that message. Paste the {count} missing image again if needed.',
  'rewind.copyMissing': 'Paste the {count} missing image again if needed.',
}

/**
 * @param language - Active locale.
 * @param notice - Complete sentence key and number of missing images.
 * @returns A single message for the existing notice line.
 */
export function imageNotice(language: keyof typeof rewindWords, notice: { key: ImageKey; count: number }) {
  const { key, count } = notice
  const template = language === 'en' && count === 1 ? singular[key] : rewindWords[language][key]
  return template.replace('{count}', String(count))
}
