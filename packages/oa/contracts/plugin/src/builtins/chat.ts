import type { DirectApi } from '../types.ts'
import { apiIds } from './ids.ts'
import { command, none, object, text } from './schema.ts'

export const chatPoints = {
  newChat:'oa:chat.new', chatView:'oa:chat.view', chatModel:'oa:chat.model', history:'oa:chat.history',
} as const

const status = object({
  instanceId: text, status: { type: 'string', enum: ['oa:connecting', 'oa:ready', 'oa:offline'] },
  workspace: { ...object({ id: text, cwd: text }), nullable: true },
  defaultDirectory: text,
}, ['instanceId', 'status', 'workspace'])

function direct<const T extends DirectApi>(api: T): T { return api }
const read = 'oa:agents.read'
const write = 'oa:agents.write'

export const chatApis = {
  bootstrap: command(apiIds.bootstrap, '查看当前工作区与连接状态', ['status'], none, status, 'oa:app.read'),
  list: direct({ id: 'oa:agents.list', method: 'fetchAgents', permission: read, type: 'call', summary: '列出对话' }),
  history: direct({ id: apiIds.history, method: 'fetchAgentHistory', permission: read, type: 'call', summary: '查询对话历史',
    command: ['agents', 'history'] }),
  get: direct({ id: 'oa:agents.get', method: 'fetchAgent', permission: read, type: 'call', summary: '读取对话' }),
  watchCreation: direct({ id: 'oa:chat.creation', method: 'observeCreation',
    permission: read, type: 'subscribe', summary: '核对新对话的创建结果' }),
  create: direct({ id: 'oa:chat.create', method: 'createAgent', permission: write, type: 'call', summary: '创建对话' }),
  send: direct({ id: 'oa:chat.send', method: 'sendAgentMessage', permission: write, type: 'call', summary: '发送消息' }),
  cancel: direct({ id: 'oa:chat.cancel', method: 'cancelAgent', permission: write, type: 'call', summary: '停止当前轮' }),
  fetch: direct({ id: 'oa:timeline.fetch', method: 'fetchAgentTimeline', permission: read, type: 'call', summary: '读取时间线' }),
  watch: direct({ id: 'oa:timeline.watch', method: 'observeTimeline', permission: read, type: 'subscribe', summary: '订阅时间线' }),
  respond: direct({ id: 'oa:permission.respond', method: 'respondToPermissionAndWait', permission: write, type: 'call', summary: '回答批准请求' }),
  watchAgents: direct({ id: 'oa:agents.watch', method: 'observeAgents', permission: read, type: 'subscribe', summary: '订阅对话清单' }),
  restore: direct({ id: 'oa:agents.restore', method: 'unarchiveAgent', permission: write, type: 'call', summary: '从归档恢复对话' }),
  providers: direct({ id: 'oa:providers.snapshot', method: 'getProvidersSnapshot', permission: read, type: 'call', summary: '读取提供方清单' }),
  /** Starts every CLI again to look at it, so this is not a read. */
  refreshProviders: direct({ id: 'oa:providers.refresh', method: 'refreshProvidersSnapshot', permission: write, type: 'call', summary: '重新检测提供方' }),
  providerControls: direct({ id: 'oa:providers.controls', method: 'listProviderControls', permission: read, type: 'call', summary: '读取提供方的开关' }),
  workspaces: direct({ id: 'oa:workspaces.list', method: 'fetchWorkspaces', permission: read, type: 'call', summary: '列出工作目录' }),
  createWorkspace: direct({ id: 'oa:workspaces.create', method: 'createWorkspace', permission: write, type: 'call', summary: '登记工作目录，可同时创建对话' }),
  setMode: direct({ id: 'oa:settings.mode', method: 'setAgentMode', permission: write, type: 'call', summary: '切换对话的权限模式' }),
  setModel: direct({ id: 'oa:settings.model', method: 'setAgentModel', permission: write, type: 'call', summary: '切换对话的模型' }),
  setThinking: direct({ id: 'oa:settings.thinking', method: 'setAgentThinkingOption', permission: write, type: 'call', summary: '切换对话的思考强度' }),
  setOptions: direct({ id: 'oa:settings.options', method: 'setAgentOptions', permission: write, type: 'call', summary: '修改对话的提供方选项' }),
  watchQueue: direct({ id: 'oa:queue.watch', method: 'agentQueue', permission: read, type: 'subscribe', summary: '订阅排队的消息' }),
  retryQueue: direct({ id: 'oa:queue.retry', method: 'agentQueue', permission: write, type: 'call', summary: '队列读取失败后重试' }),
  withdrawQueued: direct({ id: 'oa:queue.withdraw', method: 'withdrawAgentQueueItem', permission: write, type: 'call', summary: '撤回一条排队的消息' }),
  promoteQueued: direct({ id: 'oa:queue.promote', method: 'promoteAgentQueueItem', permission: write, type: 'call', summary: '让一条排队的消息立即发送' }),
}
