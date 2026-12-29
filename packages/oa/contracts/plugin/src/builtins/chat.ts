import type { DirectApi } from '../types.ts'
import { apiIds } from './ids.ts'
import { command, none, object, text } from './schema.ts'

export const chatPoints = {
  newChat:'oa:chat.new', chatView:'oa:chat.view', chatModel:'oa:chat.model', history:'oa:chat.history',
} as const

const status = object({
  instanceId: text, status: { type: 'string', enum: ['oa:connecting', 'oa:ready', 'oa:offline'] },
  workspace: { ...object({ id: text, cwd: text }), nullable: true },
})

function direct<const T extends DirectApi>(api: T): T { return api }
const read = 'oa:agents.read'
const write = 'oa:agents.write'

export const chatApis = {
  bootstrap: command(apiIds.bootstrap, '查看当前工作区与连接状态', ['status'], none, status, 'oa:app.read'),
  list: direct({ id: 'oa:agents.list', method: 'fetchAgents', permission: read, type: 'call', summary: '列出对话' }),
  history: direct({ id: apiIds.history, method: 'fetchAgentHistory', permission: read, type: 'call', summary: '查询对话历史',
    command: ['agents', 'history'] }),
  get: direct({ id: 'oa:agents.get', method: 'fetchAgent', permission: read, type: 'call', summary: '读取对话' }),
  create: direct({ id: 'oa:chat.create', method: 'createAgent', permission: write, type: 'call', summary: '创建对话' }),
  send: direct({ id: 'oa:chat.send', method: 'sendAgentMessage', permission: write, type: 'call', summary: '发送消息' }),
  cancel: direct({ id: 'oa:chat.cancel', method: 'cancelAgent', permission: write, type: 'call', summary: '停止当前轮' }),
  fetch: direct({ id: 'oa:timeline.fetch', method: 'fetchAgentTimeline', permission: read, type: 'call', summary: '读取时间线' }),
  watch: direct({ id: 'oa:timeline.watch', method: 'observeTimeline', permission: read, type: 'subscribe', summary: '订阅时间线' }),
  respond: direct({ id: 'oa:permission.respond', method: 'respondToPermissionAndWait', permission: write, type: 'call', summary: '回答批准请求' }),
  providers: direct({ id: 'oa:providers.snapshot', method: 'getProvidersSnapshot', permission: read, type: 'call', summary: '读取提供方清单' }),
}
