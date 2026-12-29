import { type PluginRecord } from '@openatelier/contracts-plugin'
import { element as el, icon } from '@openatelier/frontend-ui-base'
import { affectedPlugins, description, offeredModes, permissionLabel, verbs } from './plugin-settings.ts'
import { blocked, pluginButton, pluginTint, problem, retryButton, tile, toggle, type PluginControls } from './plugin-parts.ts'

function list(title: string, values: string[]) {
  const block = el('div', '', el('h4', '', title))
  if (values.length) block.append(el('ul', '', ...values.map(value => el('li', '', value))))
  else block.append(el('span', '', '无'))
  return block
}

function identity(item: PluginRecord) {
  const { manifest, digest } = item
  const header = el('div', 'oa-market-identity', el('b', '', manifest.name + ' · ' + manifest.version), el('code', '', manifest.id))
  if (digest) header.append(el('code', '', 'SHA-256  ' + digest))
  return header
}

function permissions(item: PluginRecord) {
  const { permissions } = item.manifest
  const lines = permissions.map(id => el('li', '', permissionLabel(id), el('code', '', id)))
  return el('section', 'oa-market-grants', el('b', '', '权限申请 · ' + permissions.length),
    lines.length ? el('ul', '', ...lines) : el('p', '', '未申请额外权限'))
}

function details(item: PluginRecord, expanded: boolean, change: (next: boolean) => void) {
  const manifest = item.manifest
  const content = el('div', 'oa-market-details')
  const fold = pluginButton('详细信息', () => {
    const opened = !!content.hidden
    content.hidden = !opened
    fold.setAttribute('aria-expanded', String(opened))
    change(opened)
  }, 'oa-market-fold')
  fold.prepend(icon('general/chevronRight', 14))
  content.hidden = !expanded
  fold.setAttribute('aria-expanded', String(expanded))
  const features = manifest.contributes.map(c => (c.label ?? c.id) + ' · ' + c.point)
  const api = manifest.apis.map(entry => entry.summary + ' · ' + entry.id + (entry.command ? ' · oa ' + entry.command.join(' ') : ''))
  const grants = item.grants ?? manifest.permissions
  const permissions = grants.map(p => permissionLabel(p) + ' · ' + p)
  const sources = el('div', 'oa-market-source', el('b', '', item.kind === 'official' ? '随应用提供' : '本机插件目录'))
  if (manifest.author) sources.append(el('span', '', manifest.author))
  if (manifest.requires?.length) sources.append(el('p', '', '依赖插件　' + manifest.requires.join('、')))
  sources.append(identity(item))
  content.append(el('div', 'oa-market-columns', list('会添加什么', [...features, ...api]),
    list(item.state === 'available' ? '申请的权限' : '已授权', permissions)), sources)
  return el('div', '', fold, content)
}

function preferences(controls: PluginControls, item: PluginRecord) {
  const { model } = controls
  const catalog = model.catalog!
  const open = offeredModes(catalog, item)
  const area = el('div', 'oa-market-options')
  if (item.kind === 'user' && item.state !== 'available') {
    const value = el('input', 'oa-name-field')
    value.defaultValue = String(item.priority)
    value.type = 'number'
    value.min = '-10000'
    value.max = '10000'
    value.step = '1'
    value.required = true
    value.setAttribute('aria-label', '优先级')
    const save = pluginButton('保存优先级', (event) => {
      if (value.reportValidity()) controls.submit(event, item, { job: 'priority', value: value.valueAsNumber })
    })
    function validate() {
      save.disabled = blocked(controls) || !value.validity.valid || value.valueAsNumber === item.priority
    }
    value.oninput = validate
    value.disabled = blocked(controls)
    validate()
    area.append(el('div', 'oa-market-option', el('span', 'oa-fill', '优先级', el('small', '', '数字越大，越优先使用')), value, save))
  }
  for (const slot of open) {
    const selected = catalog.preferences[slot]
    const current = selected === item.manifest.id
    const name = catalog.plugins.find(plugin => plugin.kind !== 'public' && plugin.manifest.id === selected)?.manifest.name
    const label = item.manifest.contributes.find(c => c.point === slot)?.label ?? permissionLabel(slot)
    const control = pluginButton(current ? '取消指定' : '指定使用',
      event => controls.submit(event, item, { job: 'prefer', slot, select: !current }))
    control.dataset.oaPreference = slot
    control.disabled = blocked(controls)
    control.title = slot
    const hint = name ? '已指定「' + name + '」' : '按优先级选择'
    area.append(el('div', 'oa-market-option', el('span', 'oa-fill', label, el('small', '', slot + ' · ' + hint)), control))
  }
  return area
}

export function pluginDetail(item: PluginRecord, controls: PluginControls, expanded: boolean, change: (next: boolean) => void,
  close: () => void, ask: (request: 'install' | 'uninstall') => void) {
  const { manifest } = item
  const available = item.state === 'available'
  const official = item.kind === 'official'
  const host = el('div', 'oa-gallery-layer')
  host.dataset.oaPluginConfirm = ''
  const shade = el('div', 'oa-gallery-shade')
  shade.onclick = close
  const exit = pluginButton('关闭详情', close, 'oa-gallery-close')
  exit.replaceChildren(icon('general/close'))
  const origin = el('div', 'oa-market-whose', el('b', '', official ? '官方插件' : '用户插件'), official ? '随应用提供' : '本机')
  const header = el('div', 'oa-market-hero', tile(item, 72), el('h3', '', manifest.name), origin, el('p', '', description(item)))
  const body = el('div', 'oa-market-rest')
  const detail = el('section', 'oa-market-plugin', exit, header, body)
  detail.dataset.oaPluginDetail = manifest.id
  detail.setAttribute('role', 'dialog')
  detail.setAttribute('aria-modal', 'true')
  detail.setAttribute('aria-label', manifest.name)
  pluginTint(detail, item)
  const error = problem(controls, item)
  if (controls.model.error) {
    const refresh = pluginButton('刷新', () => void controls.model.refresh())
    refresh.disabled = !!controls.model.pending || controls.model.checking
    body.append(el('div', 'oa-market-note', el('p', '', controls.model.error), refresh))
  }
  if (error) body.append(el('div', 'oa-market-note', el('p', '', error), retryButton(controls, item)))
  if (available) {
    const note = el('div', 'oa-market-note', el('p', '', '来自本机，来源未经核验。请先检查安装包内容。'))
    note.dataset.tone = 'warn'
    body.append(note)
  }
  const state = available ? '还没安装' : item.enabled ? '已启用' : '已停用'
  const enabled = el('div', '', el('b', '', state))
  if (!available) enabled.append(toggle(controls, item))
  const pending = controls.model.pending
  if (pending?.id === manifest.id) enabled.replaceChildren('正在' + verbs[pending.job] + '…')
  const version = el('div', '', el('b', '', manifest.version))
  if (official) version.append(el('small', '', '跟软件一起更新'))
  body.append(el('div', 'oa-market-blocks', el('div', 'oa-market-block', el('small', '', '启用'), enabled),
    el('div', 'oa-market-block', el('small', '', '版本'), version)))
  const row = el('div', 'oa-market-row')
  if (!official) {
    if (available) {
      const install = pluginButton('安装', () => ask('install'))
      install.dataset.soft = ''
      install.disabled = blocked(controls) || !item.digest
      row.append(install)
    } else {
      const uninstall = pluginButton('卸载…', () => ask('uninstall'), 'oa-market-quiet')
      uninstall.dataset.danger = ''
      uninstall.disabled = blocked(controls)
      row.append(uninstall)
    }
  }
  const settings = controls.settings(manifest.id)
  if (settings) {
    const open = pluginButton('设置', settings, 'oa-market-quiet')
    open.prepend(icon('general/settings', 14))
    row.append(open)
  }
  body.append(row, preferences(controls, item), details(item, expanded, change))
  host.append(shade, detail)
  return host
}

export function pluginConfirmation(item: PluginRecord, controls: PluginControls, job: 'install' | 'uninstall',
  cancel: () => void, source?: string) {
  const installing = job === 'install'
  const { manifest } = item
  const title = (installing ? '安装' : '卸载') + '「' + manifest.name + '」？'
  const details = el('div', 'oa-market-review')
  if (installing) {
    details.append(el('p', '', source ?? '本机插件目录 · data/plugins/'), identity(item),
      el('p', '', '只安装当前核对的版本，安装后默认停用。更换文件需要重新授权。'))
    if (manifest.frontend) details.append(el('p', '', '启用后，前端代码与应用在同一页面运行，能读取页面内容并执行操作。只授权你信任的代码。'))
    details.append(permissions(item))
  } else {
    const count = controls.count(manifest.id)
    const dependents = affectedPlugins(controls.model.catalog!, item)
    details.append(el('b', '', manifest.id + ' · ' + manifest.version),
      el('p', '', '卸载后将移除插件功能和指定偏好。原始文件和已保存的画布数据会保留。'))
    if (count) details.append(el('p', '', '画布上的 ' + count + ' 张卡会保留，重新安装并启用后可继续使用。'))
    if (dependents.length) details.append(el('p', '', '依赖此插件的功能将无法使用，涉及「' + dependents.join('」「') + '」。'))
  }
  const no = pluginButton('取消', cancel)
  const yes = pluginButton(installing ? '授权并安装' : '卸载', event => controls.submit(event, item, { job }))
  yes.toggleAttribute('data-primary', installing)
  yes.toggleAttribute('data-danger', !installing)
  yes.disabled = blocked(controls)
  const dialog = el('div', '', el('h2', '', title), details, el('div', 'oa-parts-answers', no, yes))
  dialog.setAttribute('role', 'alertdialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', title)
  if (installing) dialog.dataset.holds = 'lists'
  const shade = el('div', 'oa-parts-questionShade')
  shade.onclick = cancel
  const question = el('div', 'oa-parts-question', shade, dialog)
  question.dataset.oaPluginConfirm = ''
  return question
}
