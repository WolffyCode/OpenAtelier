const zh = {
  missingApp: '找不到 OpenAtelier，在设置里重新装一次 oa',
  intro: 'OpenAtelier 命令行工具',
  offline: 'OpenAtelier 没开',
  timeout: '等待后台服务回答超时，请先检查执行结果，不要直接重发。',
  selector: 'oa 只连接 OpenAtelier，不接受 --host 或 --home。',
  unsupported: '不支持这条命令',
  managed: '这项操作由 OpenAtelier 管理',
  invalid: '后端服务没有返回有效的命令结果',
  interrupted: '后台刚重启，这条可能已经送到，先看记录，不要直接重发',
  missingId: '编号没拿到，请用 oa ls 找这次开的对话。',
  inspect: '查看对话记录',
}

const en: typeof zh = {
  missingApp: 'OpenAtelier not found. Reinstall oa in Settings.',
  intro: 'OpenAtelier command line',
  offline: 'OpenAtelier is not running',
  timeout: 'The backend did not answer in time. Check the result before resending.',
  selector: 'oa connects only to OpenAtelier. It does not accept --host or --home.',
  unsupported: 'This command is not supported',
  managed: 'OpenAtelier manages this operation',
  invalid: 'The backend returned no valid command result',
  interrupted: 'The backend restarted. Your request may have reached the agent. Check the history before resending.',
  missingId: 'No conversation ID was returned. Use oa ls to find the new conversation.',
  inspect: 'View conversation history',
}

/** Select terminal messages using the process locale. */
export const messages = /^en(?:[_.-]|$)/iu.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '') ? en : zh
