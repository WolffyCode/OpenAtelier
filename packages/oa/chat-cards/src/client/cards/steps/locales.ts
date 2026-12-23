/** Labels for steps. */
const zh = {
  stop:'停', halt:'先停。', halted:'你停的',
  done: '{n} 步都做完了', stopped: '停在{name}', running: '正在{name}', blocked: '卡在{name}', waiting: '准备{name}',
  count: '完成 {n} / {total} 步', seconds: '{n} 秒', less: '收起', more: '看每一步', earlier: '前 {n} 步做完了', updated: '进度更新过',
  asked: '已发送', again: '从这一步重来', restart: '从「{name}」重来。', help: '让它想办法', ask: '遇到「{reason}」，有别的办法吗？',
}
const en = {
  stop:'Stop', halt:'Stop for now.', halted:'Stopped by you',
  done: '{n} steps complete', stopped: 'Stopped at {name}', running: 'Running {name}', blocked: 'Blocked on {name}', waiting: 'Next: {name}',
  count: '{n} / {total} done', seconds: '{n}s', less: 'Collapse', more: 'Show steps', earlier: '{n} complete', updated: 'Progress updated',
  asked: 'Sent', again: 'Restart here', restart: 'Restart from “{name}”.', help: 'Ask for help', ask: 'Any alternative for “{reason}”?',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaSteps: keyof typeof zh }
}

/** Card dictionaries. */
export const stepsWords = { zh, en, ja: en, de: en, fr: en, es: en, pt: en, ru: en }
