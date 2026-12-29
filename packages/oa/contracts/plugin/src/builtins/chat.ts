import { apiIds } from './ids.ts'
import { array, command, flag, none, nullable, object, text } from './schema.ts'

export const chatPoints = {
  newChat:'oa:chat.new', chatView:'oa:chat.view', chatModel:'oa:chat.model', history:'oa:chat.history',
} as const

const status = object({
  instanceId:text, status:{ type:'string',enum:['oa:connecting','oa:ready','oa:offline'] },
  workspace:{ ...object({ id:text,cwd:text }),nullable:true },
  providers:array(object({ id:text,family:{ type:'string',enum:['claude','codex'] },model:nullable,available:flag })),
})
const history = object({ agents:array(object({ id:text,title:nullable,provider:text,parentAgentId:text },['id','title','provider'])) })

export const chatApis = [
  command(apiIds.bootstrap, '查看当前工作区、连接状态和提供方', ['status'],none,status,'oa:app.read'),
  command(apiIds.history, '列出当前工作区的对话', ['agents','history'],none,history,'oa:agents.read'),
]
