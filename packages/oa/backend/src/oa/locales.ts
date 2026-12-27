const zh = {
  unsupported: '不支持这条命令',
  offline: '后台服务没能启动',
  field: '请检查配置项',
  timeout: '等待后台服务超时',
  invalid: '命令参数有误',
  replaced: '读取状态期间监护进程已更换',
  details: '无法读取后台状态详情',
  failed: '无法执行这条命令',
  listener: '无法启动 oa 命令服务',
  cleanup: '部分 oa 临时文件清理失败',
  transfer: 'oa 连接已断开',
  longPath: 'oa 套接字路径超过 103 字节',
  inUse: '另一个 oa 命令服务正在运行',
}

const en: typeof zh = {
  unsupported: 'This command is not supported',
  offline: 'The backend could not start',
  field: 'Check configuration field',
  timeout: 'Timed out waiting for the backend',
  invalid: 'Invalid command arguments',
  replaced: 'Supervisor exited or was replaced during status observation.',
  details: 'Status details unavailable',
  failed: 'The command failed',
  listener: 'Could not start the oa command service',
  cleanup: 'Some temporary oa files could not be removed',
  transfer: 'The oa connection closed',
  longPath: 'The oa socket path exceeds 103 bytes',
  inUse: 'Another oa command service is running',
}

export const messages = /^en(?:[_.-]|$)/iu.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '') ? en : zh
