import { apiIds } from './ids.ts'
import { array, command, integer, none, nullable, object, text } from './schema.ts'

const revision = object({ revision:integer })
const byId = object({ id:text })

export const managementApis = [
  command(apiIds.list, '列出插件和当前可用接口', ['plugins','list'],none,{ type:'object',format:'catalog' }),
  command(apiIds.install, '安装已核对摘要和授权的插件', ['plugins','install'],object({ id:text,digest:text,grants:array(text) }),revision),
  command(apiIds.enable, '启用已安装的用户插件', ['plugins','enable'],byId,revision),
  command(apiIds.disable, '停用用户插件并撤销贡献', ['plugins','disable'],byId,revision),
  command(apiIds.uninstall, '卸载用户插件', ['plugins','uninstall'],byId,revision),
  command(apiIds.prefer, '为扩展位置指定插件，id 传 null 可清除', ['plugins','prefer'],object({ slot:text,id:nullable }),revision),
  command(apiIds.priority, '调整插件优先级', ['plugins','priority'],object({ id:text,priority:integer }),revision),
]
