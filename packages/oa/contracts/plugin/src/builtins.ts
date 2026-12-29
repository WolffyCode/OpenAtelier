import { apiIds } from './points.ts'
import type { ApiDeclaration, PluginManifest, Schema } from './types.ts'

const text: Schema = { type:'string' }
const nullable: Schema = { type:'string',nullable:true }
const flag: Schema = { type:'boolean' }
const integer: Schema = { type:'integer' }
const array = (items: Schema): Schema => ({ type:'array',items })
const object = (properties: Record<string,Schema>, required = Object.keys(properties)): Schema => ({ type:'object',properties,required })
const revision = object({ revision:integer })
const byId = object({ id:text })
const manage = 'oa:plugins.manage'
const none = object({})
const status = object({
  instanceId:text, status:{ type:'string',enum:['oa:connecting','oa:ready','oa:offline'] },
  workspace:{ ...object({ id:text,cwd:text }),nullable:true },
  providers:array(object({ id:text,family:{ type:'string',enum:['claude','codex'] },model:nullable,available:flag })),
})
const history = object({ agents:array(object({ id:text,title:nullable,provider:text,parentAgentId:text },['id','title','provider'])) })

function command(id:string, summary:string, path:string[], input:Schema, output:Schema, permission = manage): ApiDeclaration {
  return { id, type: 'call', summary, command:path, input, output, permission }
}

/** Management uses the same registry as installed capabilities. The host supplies authentication and origin. */
export const publicManifest: PluginManifest = {
  id:'oa:core',name:'OpenAtelier',version:'1.0.0',permissions:[],contributes:[],
  apis:[
    command(apiIds.bootstrap, '查看当前工作区、连接状态和提供方', ['status'],none,status,'oa:app.read'),
    command(apiIds.history, '列出当前工作区的对话', ['agents','history'],none,history,'oa:agents.read'),
    command(apiIds.list, '列出插件和当前可用接口', ['plugins','list'],none,{ type:'object',format:'catalog' }),
    command(apiIds.install, '安装已核对摘要和授权的插件', ['plugins','install'],object({ id:text,digest:text,grants:array(text) }),revision),
    command(apiIds.enable, '启用已安装的插件', ['plugins','enable'],byId,revision),
    command(apiIds.disable, '停用插件并撤销贡献', ['plugins','disable'],byId,revision),
    command(apiIds.uninstall, '卸载用户插件', ['plugins','uninstall'],byId,revision),
    command(apiIds.prefer, '为扩展位置指定插件，id 传 null 可清除', ['plugins','prefer'],object({ slot:text,id:nullable }),revision),
    command(apiIds.priority, '调整插件优先级', ['plugins','priority'],object({ id:text,priority:integer }),revision),
  ],
}
