import { publicError, type ManagementCatalog, type PluginManagement, type PluginStream } from '@openatelier/contracts-backend'
import { apiIds, isOpenPoint, points, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'

export type Selection = {
  item: PluginRecord
  bundle: Record<string, string>
  revision: number
}
export type PluginTab = 'installed' | 'market'
export type Job = 'install' | 'uninstall' | 'enable' | 'disable' | 'priority' | 'prefer'
export type Request =
  | { job: 'install'; selection?: Selection }
  | { job: 'uninstall' | 'enable' | 'disable' }
  | { job: 'priority'; value: number }
  | { job: 'prefer'; slot: string; select: boolean }

export const verbs = {
  install: '安装', uninstall: '卸载', enable: '启用', disable: '停用', priority: '保存优先级', prefer: '指定使用',
} as const
const failures: Record<string, string> = {
  startup: '插件启动失败', dependency: '依赖的插件已停用', timeout: '插件响应超时',
  crash: '插件进程已退出', stopped: '插件已停止', frontend: '界面加载失败',
}

export function issue(record: PluginRecord) {
  if (record.error) return Object.hasOwn(failures, record.error) ? failures[record.error] : record.error
  if (record.state === 'failed') return failures.startup
  if (record.state === 'stopped') return failures.stopped
}

function failure(error: unknown) {
  const { code } = publicError(error)
  switch (code) {
    case 'oa:error.conflict': return '插件状态已改变或仍被其他插件使用，请刷新后核对。'
    case 'oa:error.forbidden': return '权限或安装包摘要不符，请刷新并重新核对。'
    case 'oa:error.unauthorized': return '登录已经过期，请重新登录。'
    case 'oa:error.offline': return '后端服务已断开，请重新连接。'
    case 'oa:error.unconfirmed': return '未收到操作回执，请刷新核对结果，避免重复提交。'
    case 'oa:error.invalid': return '插件声明或参数有误，请检查后重试。'
    case 'oa:error.not-found': return '找不到这个插件，请刷新列表。'
    case 'oa:error.timeout': return '操作超时，请刷新核对结果。'
    default: return '操作未完成，请核对插件与连接状态。'
  }
}

/** The host never presents protected entries, including on an old or malformed management snapshot. */
export function visiblePlugins(catalog: PluginCatalog, tab: PluginTab) {
  return catalog.plugins.filter(plugin => (plugin.kind === 'user' || plugin.kind === 'official') &&
    (tab === 'market' || plugin.state !== 'available')).sort((a, b) =>
    Number(a.kind === 'official') - Number(b.kind === 'official') ||
    Number(!!issue(b)) - Number(!!issue(a)) || Number(b.state === 'available') - Number(a.state === 'available'))
}

export function affectedPlugins(catalog: PluginCatalog, item: PluginRecord) {
  const affected = new Set([item.manifest.id])
  const names: string[] = []
  for (const id of affected) {
    for (const other of catalog.plugins) {
      const manifest = other.manifest
      if (other.kind !== 'user' || other.state === 'available' || affected.has(manifest.id) || !manifest.requires?.includes(id)) continue
      affected.add(manifest.id)
      names.push(manifest.name)
    }
  }
  return names
}

export function offeredModes(catalog: PluginCatalog, item: PluginRecord) {
  if (item.state !== 'active' || !item.enabled || item.kind === 'public') return []
  const providers = catalog.plugins.filter(entry => entry.enabled && entry.state === 'active').map(entry => entry.manifest)
  return Array.from(new Set(item.manifest.contributes.flatMap(c =>
    ['action', 'view', 'model', 'slot'].includes(c.kind) && isOpenPoint(c.point, providers) ? [c.point] : [])))
}

export function description(plugin: PluginRecord) {
  const { manifest } = plugin
  if (manifest.description) return manifest.description
  const labels = manifest.contributes.flatMap(item => item.label ? [item.label] : [])
  const abilities = [...new Set([...labels, ...manifest.apis.map(item => item.summary)])]
  return abilities.join('、') || manifest.id
}

export function pluginSource(plugin: PluginRecord) {
  if (plugin.kind === 'official') return '随应用提供'
  return plugin.state === 'available' ? '本机插件目录' : '已授权的本机副本'
}

export function category(plugin: PluginRecord) {
  return plugin.manifest.category ?? (plugin.kind === 'official' ? '官方插件' : '用户插件')
}

function label(item: PluginRecord) {
  return [item.manifest.name, item.manifest.id, item.manifest.author, description(item), category(item)].join(' ').normalize('NFKC').toLowerCase()
}
export function filtered(items: PluginRecord[], query: string, kind: string) {
  const words = query.trim().normalize('NFKC').toLowerCase().split(/\s+/u)
  return items.filter((plugin) => {
    if (kind && kind !== plugin.kind && category(plugin) !== kind) return false
    const source = label(plugin)
    return words.every(word => source.includes(word))
  })
}

export function permissionLabel(permission: string) {
  const labels = new Map<string, string>([
    ['oa:frontend.run', '在应用页面内运行代码，能接触当前页面内容和操作'],
    ['oa:backend.run', '在本机启动独立后台进程'], ['oa:agents.read', '读取当前工作区的对话目录'],
    ['oa:app.read', '读取当前工作区和提供方状态'], [points.newChat, '接管新建对话动作'],
    [points.chatView, '替换对话界面，可查看消息、修改草稿、发送和停止生成'],
    [points.tiles, '在宫格提供组件'], [points.settings, '添加设置页'], [points.dialog, '打开弹窗'],
    [points.search, '在搜索面板显示结果'], [points.commands, '提供命令'], [points.notifications, '发送通知'],
    [points.links, '登记页签联动'], [points.shortcuts, '注册快捷键'], [points.bars, '添加边栏按钮'],
    [points.tabMenu, '添加页签菜单项'], [points.cardMenu, '添加卡片菜单项'], [points.canvasMenu, '添加画布菜单项'],
  ])
  return labels.get(permission) ?? '访问插件声明的业务能力'
}

export function inputFor(catalog: PluginCatalog, item: PluginRecord, request: Request) {
  const selection = request.job === 'install' && request.selection
  if (selection) {
    if (selection.item !== item || selection.revision !== catalog.revision) return
  } else if (!catalog.plugins.includes(item) || item.kind === 'public') return
  const id = item.manifest.id
  if (request.job === 'install') {
    if (item.kind !== 'user' || item.state !== 'available' || !item.digest) return
    return { id, digest: item.digest, grants: item.manifest.permissions.slice(), ...(selection && { bundle: selection.bundle }) }
  }
  if (item.state === 'available') return
  switch (request.job) {
    case 'uninstall': return item.kind === 'user' ? { id } : undefined
    case 'disable': return item.enabled ? { id } : undefined
    case 'enable': return !item.enabled ? { id } : undefined
    case 'priority': {
      if (item.kind !== 'user' || !Number.isSafeInteger(request.value) || Math.abs(request.value) > 10_000) return
      return { id, priority: request.value }
    }
    case 'prefer': {
      if (!offeredModes(catalog, item).includes(request.slot)) return
      if (!request.select && catalog.preferences[request.slot] !== id) return
      return { id: request.select ? id : null, slot: request.slot }
    }
  }
}

/** Authoritative state comes from management replies. Browser-specific failures stay in the window. */
export class PluginSettings {
  private readonly service: PluginManagement
  private readonly listeners = new Set<() => void>()
  private feed?: PluginStream<ManagementCatalog>
  private generation = 0
  private reads = 0
  private ended = false
  private source?: ManagementCatalog
  private working?: { id: string; job: Job }
  private reading = false
  private online = false
  private message = ''
  private at?: number

  constructor(service: PluginManagement) {
    this.service = service
  }

  subscribe(update: () => void) {
    this.listeners.add(update)
    return () => { this.listeners.delete(update) }
  }
  get catalog() { return this.source }
  get pending() { return this.working }
  get checking() { return this.reading }
  get available() { return this.online }
  get readOnly() { return this.source?.settingsIssue === 'registry' }
  get error() {
    if (this.message) return this.message
    if (this.readOnly) return '插件授权记录不可用，已暂停所有变更。请检查数据目录中的授权记录并重启后端服务。'
    if (this.source?.settingsIssue === 'source') return '无法读取本机插件目录。仍可管理已安装插件，也可以点“添加”选择文件。请检查目录和权限后刷新。'
    return ''
  }
  get checkedAt() { return this.at }

  private changed() {
    if (this.ended) return
    for (const update of this.listeners) update()
  }

  private accept(catalog: ManagementCatalog) {
    if (this.source && catalog.revision < this.source.revision) return
    this.source = catalog
    this.online = true
    this.at = Date.now()
    this.message = ''
  }

  async follow() {
    if (this.ended || this.feed) return
    const generation = ++this.generation
    try {
      this.feed = this.service.changes()
      for await (const next of this.feed) {
        if (generation !== this.generation || this.ended) return
        this.accept(next)
        this.changed()
      }
    } catch (error) {
      if (generation !== this.generation) return
      this.message = failure(error)
    } finally {
      if (generation === this.generation && !this.ended) {
        this.feed = undefined
        this.online = false
        this.message ||= '管理连接已断开，请刷新。'
        this.changed()
      }
    }
  }

  async refresh() {
    if (this.ended || this.working || this.reading) return
    if (!this.feed) void this.follow()
    const generation = this.generation
    const read = ++this.reads
    this.reading = true
    this.changed()
    try {
      const value = await this.service.catalog()
      if (read === this.reads && generation === this.generation && !this.ended) this.accept(value)
    } catch (error) {
      if (read !== this.reads || generation !== this.generation || this.ended) return
      this.message = failure(error)
      this.online = false
    } finally {
      if (read === this.reads) this.reading = false
      this.changed()
    }
  }

  async inspect(bundle: Record<string, string>): Promise<Selection> {
    const revision = this.source?.revision
    if (this.readOnly) throw new Error(this.error)
    if (!this.online || this.ended || revision === undefined) throw new Error('管理连接已断开，请刷新。')
    let item
    try { item = await this.service.inspect(bundle) }
    catch (error) { throw new Error(failure(error)) }
    if (this.ended || this.readOnly || !this.online || this.source?.revision !== revision) throw new Error('插件目录已改变，请重新选择文件。')
    if (item.kind !== 'user' || item.state !== 'available' || !item.digest) throw new Error('无法核对本机插件，请检查文件。')
    return { item, bundle, revision }
  }

  async apply(event: Event, item: PluginRecord, request: Request) {
    if (this.ended || this.readOnly || !this.source || this.working || this.reading || !this.online) return false
    const input = inputFor(this.source, item, request)
    if (!input) {
      this.message = '插件状态已改变，请重新核对。'
      this.changed()
      return false
    }
    const generation = this.generation
    this.working = { id: item.manifest.id, job: request.job }
    try {
      // The original event must still be dispatching when the host asks for authorization.
      const pending = this.service.apply(event, apiIds[request.job], input, this.source.revision)
      this.message = ''
      this.changed()
      const next = await pending
      if (this.ended || generation !== this.generation) return false
      this.accept(next)
      return true
    } catch (error) {
      if (generation !== this.generation || this.ended) return false
      this.message = failure(error)
      if (['oa:error.offline', 'oa:error.unauthorized'].includes(publicError(error).code)) this.online = false
      return false
    } finally {
      this.working = undefined
      this.changed()
    }
  }

  dispose() {
    this.ended = true
    this.generation++
    this.listeners.clear()
    void this.feed?.release().catch(() => {})
    this.feed = undefined
  }
}
