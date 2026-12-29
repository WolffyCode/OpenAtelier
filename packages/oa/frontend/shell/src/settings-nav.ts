import { element as el, icon, paletteVar } from '@openatelier/frontend-ui-base'
import { button, type Panels } from './panel.ts'
import { gallery } from './plugin-gallery.ts'
import { issue, visiblePlugins, type PluginTab } from './plugin-settings.ts'
import type { PluginControls } from './plugin-parts.ts'

type ExtensionPage = {
  id: string
  owner: string
  label: string
  glyph: string
  color?: string
  signal: AbortSignal
  mount(root: HTMLElement): { dispose(): void }
}
export type SettingsHost = {
  panels: Panels
  management: Omit<PluginControls, 'settings' | 'submit'>
  general: ExtensionPage['mount']
  pages(): ExtensionPage[]
}

const canvas = 'oa:canvas.design'
const plugins = 'oa:app.plugins'

/** Keep the protected pages alive while user contributions come and go. */
export function settingsNav(host: SettingsHost, refresh: () => void) {
  const { model, failed } = host.management
  const shade = el('div', 'oa-settings-shade')
  shade.onclick = host.panels.close
  const back = button('返回', host.panels.close, 'arrow-left', 'oa-settings-back')
  back.append(el('span', '', '返回'))
  const input = el('input')
  input.placeholder = '搜索设置'
  input.type = 'search'
  input.setAttribute('aria-label', input.placeholder)
  const tree = el('div', 'oa-settings-tree')
  tree.setAttribute('role', 'tree')
  tree.setAttribute('aria-label', '设置')
  const nav = el('aside', 'oa-settings-nav', back, el('label', 'oa-settings-field', icon('general/search'), input), tree)
  const content = el('div', 'oa-settings-content')
  const heading = el('header', 'oa-settings-head', el('h2', 'oa-settings-title', '画布设计'))
  const main = el('section', 'oa-settings-main', heading, content)
  const panel = el('div', 'oa-settings-panel', nav, main)
  const box = el('div', 'oa-settings-layer', shade, panel)
  const signal = host.panels.open(canvas, box)
  const general: ExtensionPage = {
    id: 'oa:app.general', owner: 'oa:core', label: '通用', glyph: 'general/settings', signal, mount: host.general,
  }
  let page: { dispose(): void; signal: AbortSignal } | undefined
  let market: ReturnType<typeof gallery> | undefined
  let systemOpen = true
  let pluginsOpen = true
  let pages = host.pages()
  content.dataset.oaSettingsPage = canvas

  function clear() {
    page?.dispose()
    page = undefined
    market?.dispose()
    market = undefined
    content.replaceChildren()
    content.scrollTop = 0
  }
  function select(id: string) {
    content.dataset.oaSettingsPage = id
    for (const node of tree.querySelectorAll<HTMLElement>('[role=treeitem]')) {
      const key = node.dataset.oaSettingsRow
      node.setAttribute('aria-selected', String(key === id))
      node.toggleAttribute('data-holds-current', key === plugins && id.startsWith(plugins + '.'))
    }
  }
  function openPage(entry?: ExtensionPage) {
    clear()
    select(entry?.id ?? canvas)
    heading.replaceChildren(el('h2', 'oa-settings-title', entry?.label ?? '画布设计'))
    if (!entry) return refresh()
    try {
      const component = entry.mount(content)
      page = { dispose: () => component.dispose(), signal: entry.signal }
    } catch { openPage() }
  }
  function show(tab: PluginTab) {
    if (market) return market.switchTab(tab)
    clear()
    const last = el('li', '', el('span', '', '界面插件'))
    last.setAttribute('aria-current', 'page')
    heading.replaceChildren(el('ol', 'oa-settings-path',
      el('li', '', el('span', '', '系统'), icon('general/chevronRight', 13)), last))
    market = gallery({
      ...host.management, panel, main, content,
      select: name => select(plugins + '.' + name),
      settings(id) {
        const entry = pages.find(p => p.owner === id)
        return entry && (() => openPage(entry))
      },
    }, tab)
    void model.refresh()
  }
  const mark = el('span', 'oa-settings-count')
  mark.dataset.bad = ''
  function count() {
    const items = model.catalog ? visiblePlugins(model.catalog, 'installed') : []
    const errors = items.filter(item => issue(item) || (item.enabled && failed(item.manifest.id))).length
    mark.hidden = !errors
    mark.textContent = String(errors)
    mark.title = errors + ' 个插件出错'
  }
  const unsubscribe = model.subscribe(count)
  signal.addEventListener('abort', () => { unsubscribe(); clear() }, { once: true })
  function draw() {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.oaSettingsRow : undefined
    tree.replaceChildren()
    const query = input.value.trim().toLowerCase()
    const matches = (name: string) => name.toLowerCase().includes(query)
    const narrow = matchMedia('(width < 900px)').matches
    const expanded = systemOpen || !!query || narrow
    const children = pluginsOpen || !!query
    const system = matches('系统')
    const list = system || matches('界面插件')
    const found = list || matches('已安装') || matches('插件市场')
    function row(id: string, label: string, level: number, press: () => void, glyph?: string, color?: string,
      toggle?: () => void, open?: boolean) {
      const node = el('div', 'oa-settings-row')
      node.setAttribute('role', 'treeitem')
      node.setAttribute('aria-level', String(level))
      node.setAttribute('aria-label', label)
      node.title = label
      node.tabIndex = 0
      node.dataset.oaSettingsRow = id
      if (level < 3) {
        const arrow = el('span', 'oa-settings-arrow')
        if (toggle) {
          node.setAttribute('aria-expanded', String(open))
          arrow.append(icon(open ? 'general/chevronDown' : 'general/chevronRight', 13))
          arrow.onclick = (event) => { event.stopPropagation(); toggle() }
        }
        node.append(arrow)
      }
      if (glyph) {
        const face = el('span', 'oa-settings-icon', icon(glyph, 16))
        if (color) face.style.color = paletteVar(color)
        node.append(face)
      }
      node.append(el('span', 'oa-settings-name', label))
      node.onclick = press
      node.onkeydown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') press()
        else if (event.key === 'ArrowDown') (node.nextElementSibling as HTMLElement | null)?.focus()
        else if (event.key === 'ArrowUp') (node.previousElementSibling as HTMLElement | null)?.focus()
        else if (toggle && event.key === (open ? 'ArrowLeft' : 'ArrowRight')) toggle()
        else return
        event.preventDefault()
      }
      tree.append(node)
      if (id === focused) node.focus({ preventScroll: true })
      return node
    }
    function toggleSystem() { systemOpen = !systemOpen; draw() }
    function togglePlugins() { pluginsOpen = !pluginsOpen; draw() }
    if (found || matches(general.label) || matches('画布设计') || pages.some(p => matches(p.label))) {
      row('oa:app.system', '系统', 1, toggleSystem, undefined, undefined, toggleSystem, expanded)
    }
    if (expanded) {
      if (system || matches(general.label)) row(general.id, general.label, 2, () => openPage(general), general.glyph)
      if (system || matches('画布设计')) row(canvas, '画布设计', 2, () => openPage(), 'canvas-default')
      if (found) {
        row(plugins, '界面插件', 2, () => {
          if (!pluginsOpen) togglePlugins()
          show('installed')
        }, 'lucide/puzzle', undefined, togglePlugins, children).append(mark)
        if (children) {
          if (list || matches('已安装')) row(plugins + '.installed', '已安装', 3, () => show('installed'))
          if (list || matches('插件市场')) row(plugins + '.market', '插件市场', 3, () => show('market'))
        }
      }
      for (const entry of pages) {
        if (!system && !matches(entry.label)) continue
        const node = row(entry.id, entry.label, 2, () => openPage(entry), entry.glyph, entry.color)
        node.dataset.oaPluginPage = entry.id
      }
    }
    if (!tree.childElementCount) tree.append(el('p', 'oa-settings-none', '没有找到设置'))
    select(content.dataset.oaSettingsPage!)
    count()
  }
  box.addEventListener('oa:settings.refresh', () => {
    pages = host.pages()
    draw()
    if (page?.signal.aborted) show('installed')
    else if (market) market.render()
    else if (!page) refresh()
  }, { signal })
  input.oninput = draw
  matchMedia('(width < 900px)').addEventListener('change', draw, { signal })
  draw()
  return { content, activeCanvas: () => !signal.aborted && content.dataset.oaSettingsPage === canvas }
}
