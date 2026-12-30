import { PALETTE_NAMES, isGlyph } from './appearance.ts'
import type { ApiDeclaration, Json, PluginCatalog, PluginManifest, Schema } from './types.ts'
import { acceptsPoint } from './points.ts'

/** Errors identify the broken declaration rule, never the submitted value. */
export class PluginContractError extends Error {
  readonly code = 'oa:error.invalid'
}

function check(condition: unknown, reason = '插件声明无效'): asserts condition {
  if (!condition) throw new PluginContractError(reason)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/\p{Cc}/u.test(value)
}

function identifier(value: unknown): value is string {
  return text(value) && value.length <= 192 && /^oa:[a-zA-Z][\w-]*(?:\.[a-zA-Z0-9][\w-]*)*$/u.test(value)
}
function name(value: string) {
  return /^[a-zA-Z][\w-]{0,63}$/u.test(value) && !['constructor','prototype','__proto__'].includes(value)
}
function unique(values: unknown[]) {
  return new Set(values).size === values.length
}
function priority(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 10000
}
function record(value: unknown): value is Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
function fields(value: unknown, allowed: string[]): asserts value is Record<string,unknown> {
  check(record(value) && Object.keys(value).every(key => allowed.includes(key)), '声明含未知字段')
}
function list(value: unknown, limit = 256): asserts value is unknown[] {
  check(Array.isArray(value) && value.length <= limit)
}
function ids(value: unknown): asserts value is string[] {
  list(value)
  check(value.every(identifier) && unique(value), '标识需要 oa: 前缀且不能重复')
}

function json(value: unknown, depth = 0): asserts value is Json {
  check(depth < 48, '数据嵌套超限')
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return
  if (Array.isArray(value)) {
    for (const item of value) json(item,depth+1)
    return
  }
  check(record(value),'数据不是 JSON')
  for (const [key,item] of Object.entries(value)) {
    check(!['constructor','prototype','__proto__'].includes(key),'数据含非法字段名')
    json(item,depth+1)
  }
}

function primitive(schema: Schema, value: unknown) {
  if (value === null) return schema.type === 'null' || schema.nullable === true
  if (schema.type === 'number') return Number.isFinite(value)
  if (schema.type === 'integer') return Number.isSafeInteger(value)
  return typeof value === schema.type
}

function schema(value: unknown, depth = 0): asserts value is Schema {
  check(depth <= 16,'参数声明嵌套超限')
  fields(value,['type','properties','required','items','description','enum','nullable','format'])
  check(text(value.type) && ['array','object','string','integer','boolean','number','null'].includes(value.type))
  if ('description' in value) check(text(value.description))
  if ('nullable' in value) check(typeof value.nullable === 'boolean')
  if ('format' in value) {
    check(value.type === 'object' && value.format === 'catalog' && Object.keys(value).length === 2)
    return
  }
  if ('properties' in value || 'required' in value) check(value.type === 'object')
  if (value.type === 'object') {
    const properties = value.properties ?? {}
    check(record(properties) && Object.keys(properties).length <= 128)
    for (const [key,child] of Object.entries(properties)) {
      check(name(key),'非法参数名')
      schema(child,depth+1)
    }
    if ('required' in value) {
      list(value.required)
      check(value.required.every(key => text(key) && Object.hasOwn(properties,key)) && unique(value.required))
    }
  }
  if (value.type === 'array') schema(value.items,depth+1)
  else check(!('items' in value))
  if ('enum' in value) {
    list(value.enum)
    check(value.type !== 'array' && value.type !== 'object' && unique(value.enum) && value.enum.length > 0)
    check(value.enum.every(item => primitive(value as Schema,item)))
  }
}

function validate(type: Schema, value: unknown, path: string) {
  if (type.format === 'catalog') return void parseCatalog(value)
  if (type.nullable && value === null) return
  if (type.type === 'object') {
    check(record(value),path+' 应为对象')
    const properties = type.properties ?? {}
    for (const key of type.required ?? []) check(Object.hasOwn(value,key),path+' 缺少 '+key)
    for (const [key,item] of Object.entries(value)) {
      check(Object.hasOwn(properties,key),path+' 包含未声明的字段')
      validate(properties[key]!,item,path+'.'+key)
    }
    return
  }
  if (type.type === 'array') {
    check(Array.isArray(value),path+' 应为数组')
    for (const item of value) validate(type.items!,item,path+'[]')
    return
  }
  check(primitive(type,value) && (!type.enum || type.enum.some(option => option === value)),path+' 类型或取值错误')
}

/** Check both incoming arguments and outgoing results against the same descriptor. */
export function validateValue(type: Schema, value: unknown): Json {
  json(value)
  validate(type,value,'数据')
  return value
}

export function parseApi(value: unknown): ApiDeclaration {
  fields(value,['id','summary','permission','input','output','command','type','method'])
  check(identifier(value.id) && identifier(value.permission) && text(value.summary))
  if ('method' in value) {
    check(text(value.method) && !('input' in value) && !('output' in value))
    check(value.type === 'call' || value.type === 'subscribe')
  } else {
    schema(value.input)
    schema(value.output)
    check(value.input.type === 'object' && !value.input.nullable && !value.input.format,'参数必须是对象')
    check(value.type === 'call' || value.type === 'subscribe' || value.type === 'duplex')
  }
  if ('command' in value) {
    list(value.command,8)
    check(value.type === 'call' && value.command.length && value.command.every(word => text(word) && /^[a-z][a-z0-9-]{0,62}$/u.test(word)),
      '命令路径无效，订阅不能注册为命令')
  }
  return value as ApiDeclaration
}

/** A command name cannot hide a subcommand or be hidden by one. */
export function checkApiNames(apis: ApiDeclaration[]) {
  check(unique(apis.map(item => item.id)), '接口名称冲突')
  const paths = apis.flatMap(item => item.command ? [item.command.join(' ')] : [])
  const names = new Set(paths)
  check(names.size === paths.length && paths.every((path) => {
    const words = path.split(' ')
    return words.every((_,i) => i === 0 || !names.has(words.slice(0,i).join(' ')))
  }), '命令路径冲突')
}

const settingsFields = ['group','order','opensFirstChild','pages','rows']

function rowWords(value: unknown) {
  list(value,64)
  const anchors = value.map((row) => {
    fields(row,['anchor','words'])
    check(text(row.anchor))
    list(row.words,32)
    check(row.words.length && row.words.every(text))
    return row.anchor
  })
  check(unique(anchors),'同一页的行标识重复')
}

/** @returns The identifiers of the pages below a settings page. */
function settingsPages(item: Record<string,unknown>) {
  if (!settingsFields.some(field => field in item)) return []
  check(item.kind === 'settings','只有设置页能带分组、子页和搜索词')
  if ('group' in item) check(item.group === 'system' || item.group === 'components' || item.group === 'host')
  if ('order' in item) check(priority(item.order))
  if ('opensFirstChild' in item) check(typeof item.opensFirstChild === 'boolean')
  if ('rows' in item) rowWords(item.rows)
  if (!('pages' in item)) {
    check(item.opensFirstChild !== true,'没有子页可以打开')
    return []
  }
  list(item.pages,32)
  const pages = item.pages.map((page) => {
    fields(page,['id','label','isUnlisted','isTab','rows'])
    check(identifier(page.id) && page.id.startsWith(item.id+'.') && text(page.label),'子页标识要以所在页的标识开头')
    for (const key of ['isUnlisted','isTab']) if (key in page) check(typeof page[key] === 'boolean')
    if ('rows' in page) rowWords(page.rows)
    return page.id
  })
  check(pages.length,'子页不能为空')
  return pages
}

export function parseManifest(value: unknown): PluginManifest {
  json(value)
  fields(value,['id','name','version','permissions','apis','backend','frontend','contributes','requires','points',
    'icon','description','author','source','category'])
  check(identifier(value.id) && text(value.name) && text(value.version))
  for (const key of ['description','author','category']) {
    if (!(key in value)) continue
    const label = value[key]
    check(text(label) && !/[\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(label) &&
      /[^\p{Default_Ignorable_Code_Point}\p{Z}\p{M}\p{Cf}]/u.test(label), '插件介绍仅接受可显示文本')
  }
  if ('source' in value) {
    const address = value.source
    check(text(address) && /^https:\/\/[^/?#@]+/iu.test(address) && !/[\\\s]/u.test(address) && URL.canParse(address))
    const url = new URL(address)
    check(url.protocol === 'https:' && url.hostname && !url.username && !url.password)
  }
  if ('icon' in value) {
    const icon = value.icon
    fields(icon,['glyph','color'])
    check(isGlyph(icon.glyph) && PALETTE_NAMES.some(color => color === icon.color), '图标与色彩须使用内置名称')
  }
  ids(value.permissions)
  if ('backend' in value) check(value.backend === 'backend.mjs')
  if ('frontend' in value) check(value.frontend === 'frontend.mjs')
  if ('requires' in value) {
    ids(value.requires)
    check(!value.requires.includes(value.id))
  }
  list(value.apis)
  const apis = value.apis.map(parseApi)
  checkApiNames(apis)
  list(value.contributes)
  const contributions = value.contributes.flatMap((item) => {
    fields(item,['id','point','kind','label','icon','action','priority','key','api','text','payload','when',...settingsFields])
    check(identifier(item.id) && identifier(item.point))
    check(text(item.kind) && ['action','model','view','menu','button','shortcut','tab','panel','tile','slot','search',
      'link','settings','bar','command'].includes(item.kind), '不认识的贡献类型')
    for (const key of ['label','icon','key','text']) if (key in item) check(text(item[key]))
    for (const key of ['action','api']) if (key in item) check(identifier(item[key]))
    if ('priority' in item) check(priority(item.priority))
    if ('when' in item) check(text(item.when) && ['always','active','draft','ready','selection'].includes(item.when))
    return [item.id,...settingsPages(item)]
  })
  check(unique(contributions),'插件贡献标识重复')
  if ('points' in value) {
    list(value.points)
    const declared = value.points.map((point) => {
      fields(point,['id','mode','kind','replaceable'])
      check(identifier(point.id) && point.id.startsWith(value.id+'.') && typeof point.replaceable === 'boolean')
      check(text(point.mode) && ['first','all','sequence'].includes(point.mode))
      check(text(point.kind) && ['action','view','model','slot'].includes(point.kind))
      check(point.kind === 'action' || point.mode === 'first','只有动作可声明多实现策略')
      return point.id
    })
    check(unique(declared),'扩展点标识重复')
  }
  return value as PluginManifest
}

export function parseUserManifest(value: unknown): PluginManifest {
  const plugin = parseManifest(value)
  const match = /^oa:user\.([a-z][a-z0-9-]{0,62})$/u.exec(plugin.id)
  check(match && !['plugins','agents','status','help'].includes(match[1]!),'用户插件命名空间无效')
  const own = (id:string) => id.startsWith(plugin.id+'.')
  const depends = (id:string) => plugin.requires?.some(owner => owner.startsWith('oa:user.') && id.startsWith(owner+'.'))
  const granted = (id:string) => plugin.permissions.includes(id)
  for (const id of plugin.permissions) {
    check(id !== 'oa:plugins.manage' && id !== 'oa:app.manage', '权限不可申请')
    if (id.startsWith('oa:user.')) check(own(id) || depends(id), '未声明授权所属的依赖')
  }
  if (plugin.backend) check(granted('oa:backend.run'),'缺少后台执行权限声明')
  if (plugin.frontend) check(granted('oa:frontend.run'),'缺少前端执行权限声明')
  for (const api of plugin.apis) {
    check(!('method' in api) && plugin.backend && own(api.id) && own(api.permission) && granted(api.permission),'接口归属或权限无效')
    check(!api.command || api.command[0] === match[1],'命令需要使用插件自己的命名空间')
  }
  for (const item of plugin.contributes) {
    check(own(item.id),'贡献标识不属于本插件')
    check(!item.group || item.group === 'components','用户插件的设置页只能放在组件里')
    if (own(item.point)) {
      check(plugin.points?.some(p => p.id === item.point && p.kind === item.kind),'自有扩展点未声明或类型不一致')
    } else {
      check(granted(item.point) && (depends(item.point) || acceptsPoint(item.point,item.kind)), '扩展点不接受该类型或未获授权')
    }
    if (item.action) {
      const target = item.action
      check(target !== item.id && target !== item.point,'动作不可指向其自身')
      if (own(target)) {
        const point = plugin.points?.find(p => p.id === target)
        const entry = plugin.contributes.find(c => c.id === target)
        check(point?.kind === 'action' || (!point && entry && ['action','panel','slot','tab'].includes(entry.kind)),
          '动作目标不存在或类型不匹配')
      } else {
        check(granted(target) && (depends(target) || acceptsPoint(target,'action')), '该位置不是可调用的动作')
      }
    }
    if (item.kind === 'action' || item.kind === 'view') {
      check(plugin.frontend || item.text || item.action || item.api,'动作或视图缺少实现')
    }
    if (item.kind === 'model') check(plugin.frontend,'模型必须提供前端实现')
    if (item.api) {
      check(!item.action,'贡献不能同时指定动作和接口')
      if (!item.api.startsWith('oa:user.')) continue
      if (depends(item.api)) continue
      const definition = plugin.apis.find(api => api.id === item.api)
      check(definition && granted(definition.permission), '接口不存在或无权引用')
      if (!('method' in definition) && item.payload !== undefined) validateValue(definition.input, item.payload)
    }
  }
  return plugin
}

function publication(date: unknown) {
  check(text(date) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date.slice(0, 10)).toISOString().startsWith(date.slice(0, 10)))
}

/** Validate authoritative snapshots without allowing users to provide installation origin. */
export function parseCatalog(value: unknown): PluginCatalog {
  json(value)
  fields(value,['revision','plugins','apis','preferences'])
  check(Number.isSafeInteger(value.revision) && Number(value.revision) >= 0 && record(value.preferences))
  check(Object.entries(value.preferences).every(([key,id]) => identifier(key) && identifier(id)))
  list(value.apis,4096)
  checkApiNames(value.apis.map(parseApi))
  list(value.plugins,1024)
  const owners = value.plugins.map((entry) => {
    fields(entry,['manifest','kind','state','enabled','priority','digest','grants','error','publishedAt','downloads','listName','preview','releases'])
    check(typeof entry.enabled === 'boolean' && priority(entry.priority))
    check(text(entry.kind) && ['public','official','user'].includes(entry.kind))
    check(text(entry.state) && ['available','active','disabled','stopped','failed'].includes(entry.state))
    if ('publishedAt' in entry) publication(entry.publishedAt)
    if ('listName' in entry) check(text(entry.listName) && entry.listName.length <= 200)
    if ('preview' in entry) check(text(entry.preview) && /^\/oa:wire\/[1-9]\d{0,4}\/preview\/[a-f0-9]{64}$/u.test(entry.preview))
    if ('releases' in entry) {
      list(entry.releases,500)
      for (const release of entry.releases) {
        fields(release,['version','publishedAt','notes'])
        check(text(release.version) && release.version.length <= 128)
        if ('publishedAt' in release) publication(release.publishedAt)
        list(release.notes,40)
        check(release.notes.every(note => text(note) && note.length <= 200))
      }
    }
    if ('downloads' in entry) {
      const stats = entry.downloads
      fields(stats, ['total','countedAt'])
      check(Number.isSafeInteger(stats.total) && Number(stats.total) >= 0 && text(stats.countedAt))
    }
    if ('grants' in entry) ids(entry.grants)
    if ('digest' in entry) check(typeof entry.digest === 'string' && /^[0-9a-f]{64}$/u.test(entry.digest))
    if ('error' in entry) check(text(entry.error))
    const manifest = entry.kind === 'user' ? parseUserManifest(entry.manifest) : parseManifest(entry.manifest)
    if (entry.kind === 'public') check(manifest.id === 'oa:core')
    if (entry.kind !== 'user') check(entry.enabled && entry.state === 'active')
    if (entry.kind === 'official') check(!manifest.id.startsWith('oa:user.') && manifest.id !== 'oa:core')
    return manifest.id
  })
  check(unique(owners))
  return value as PluginCatalog
}
