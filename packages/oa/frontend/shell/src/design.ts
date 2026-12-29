import { confirm, element as el, icon, projectColorOf, projectColorVar, toast } from '@openatelier/frontend-ui-base'
import { inMode, type CanvasMode } from '@openatelier/frontend-canvas'
import { active, factory, updateBoard, type Layout, type Board, type Design } from './layout.ts'
import { idsOn, type BarLayout } from './bar-layout.ts'
import { button, square, type Panels } from './panel.ts'
import { modes } from './commands.ts'

const modeLabel = (mode: CanvasMode) => modes.find(item => item.mode === mode)!.label
const descriptions = {
  free: '往哪都能长，能缩放', right: '只往右长，上下到窗口为止', down: '只往下长，左右到窗口为止', fixed: '画布就是这一屏',
}

export function appearance(board: Board, doc: Layout) {
  return board.bars ?? doc.defaults?.bars ?? factory.bars
}

/** Editing a follower back to the default makes it a follower again. */
export function arrange(doc: Layout, id: string | undefined, bars: BarLayout) {
  const defaults = doc.defaults ?? factory
  if (!id) return { ...doc, defaults: { ...defaults, bars } }
  const follows = JSON.stringify(defaults.bars) === JSON.stringify(bars)
  return updateBoard(doc, id, board => ({ ...board, bars: follows ? undefined : bars }))
}

export type ExtensionPage = { id: string; label: string; glyph: string; mount(root: HTMLElement): { dispose(): void } }

type DesignHost = {
  pages?(): ExtensionPage[]
  get(): Layout
  set(doc: Layout): void
  panels: Panels
}

/** Always calculate inactive canvases against their own bars and the current viewport. */
export async function changeMode(host: DesignHost, id: string | undefined, mode: CanvasMode) {
  const doc = host.get()
  if (!id) {
    host.set({ ...doc, defaults: { ...(doc.defaults ?? factory), mode } })
    return
  }
  const item = doc.boards.find(board => board.canvas.id === id)
  if (!item || item.canvas.mode === mode) return
  const { canvas } = item
  const bars = appearance(item, doc)
  const shown = (edge: 'left' | 'right' | 'bottom') => !item.hidden && !!idsOn(bars[edge]).length
  const area = {
    width: Math.max(1, innerWidth - (shown('left') ? 40 : 0) - (shown('right') ? 40 : 0)),
    height: Math.max(1, innerHeight - 38 - (shown('bottom') ? 38 : 0)),
  }
  const next = inMode({ ...canvas, mode }, area)
  const displaced = canvas.cards.filter((card, i) => {
    const after = next.cards[i]!
    return after.x !== card.x || after.y !== card.y || after.w !== card.w || after.h !== card.h
  })
  if (displaced.length) {
    const names = displaced.map(c => c.name || c.tabs[0]?.name || '对话').join('、')
    const agreed = await confirm({
      title: '换成' + modeLabel(mode) + '？', accept: '切换',
      body: descriptions[mode] + '。有 ' + displaced.length + ' 张卡在范围外：' + names +
        '。只换「' + canvas.name + '」这张画布。换回无限画布时，挪进来的卡不会自己回去。',
    })
    if (!agreed) return
    if (host.get().boards.find(board => board.canvas.id === id)?.canvas !== canvas) {
      toast('画布已经改动，请重新选择模式')
      return
    }
  }
  host.set(updateBoard(host.get(), id, board => ({ ...board, canvas: next })))
}

export function pictureContents(item?: Board) {
  const lights = el('span', 'oa-editor-lights', el('i'), el('i'), el('i'))
  const badge = item ? square(item.canvas.color, 16) : el('i', 'oa-editor-noColor')
  const scene = el('div', 'oa-editor-scene', lights, el('span', 'oa-editor-canvas', badge, el('span', '', item?.canvas.name ?? '新画布')))
  scene.setAttribute('aria-hidden', 'true')
  if (!item) {
    scene.append(el('div', 'oa-editor-card oa-editor-newCard', el('header', '', '新页签'),
      el('div', 'oa-editor-grid', el('span', '', icon('g-chat')))))
    return scene
  }
  for (const [part, name, lines] of [
    ['Main', '对话', [72, 48, 60, 36, 66, 52, 72, 48]],
    ['Top', '目录树', [72, 48, 60, 36]],
    ['Bottom', '终端', [72, 48, 60]],
  ] as const) {
    const card = el('div', 'oa-editor-card oa-editor-card' + part, el('header', '', name))
    for (const width of lines) {
      const line = el('u')
      line.style.width = width + '%'
      card.append(line)
    }
    scene.append(card)
  }
  return scene
}

/** The protected canvas page and the current set of registered pages share one settings panel. */
export function design(host: DesignHost, editor: (root: HTMLElement, item: Board | undefined,
  layout: BarLayout, put: (next: BarLayout) => void) => void) {
  let selected: string | undefined = host.get().selected
  const shade = el('div', 'oa-settings-shade')
  shade.onclick = host.panels.close
  const back = button('返回', host.panels.close, 'arrow-left', 'oa-settings-back')
  back.append('返回')
  const input = el('input')
  input.placeholder = '搜索设置'
  input.type = 'search'
  const page = el('div', 'oa-settings-row', icon('canvas-default'), el('span', 'oa-settings-name', '画布设计'))
  page.setAttribute('aria-selected', 'true')
  page.setAttribute('role', 'treeitem')
  const tree = el('div', 'oa-settings-tree', page)
  const nav = el('aside', 'oa-settings-nav', back, el('label', 'oa-settings-field', icon('general/search'), input),
    tree)
  const content = el('div', 'oa-settings-content')
  content.dataset.oaSettingsPage = 'oa:canvas.design'
  const heading = el('header', 'oa-settings-head', el('h2', 'oa-settings-title', '画布设计'))
  const main = el('section', 'oa-settings-main', heading, content)
  const box = el('div', 'oa-settings-layer', shade, el('div', 'oa-settings-panel', nav, main))
  const signal = host.panels.open('oa:canvas.design', box)
  let selectedPage: { dispose(): void } | undefined
  function clear() {
    selectedPage?.dispose()
    selectedPage = undefined
    for (const item of tree.children) item.setAttribute('aria-selected', 'false')
    content.replaceChildren()
  }
  signal.addEventListener('abort', clear, { once: true })
  input.oninput = () => {
    for (const node of tree.querySelectorAll<HTMLElement>('[role=treeitem]')) node.hidden = !node.textContent?.includes(input.value.trim())
  }
  page.tabIndex = 0
  page.onclick = () => {
    clear()
    page.setAttribute('aria-selected', 'true')
    content.dataset.oaSettingsPage = 'oa:canvas.design'
    heading.firstElementChild!.textContent = '画布设计'
    refresh()
  }
  page.onkeydown = (event) => { if (event.key === 'Enter') page.click() }
  for (const contribution of host.pages?.() ?? []) {
    const node = el('div', 'oa-settings-row', icon(contribution.glyph), el('span', 'oa-settings-name', contribution.label))
    node.setAttribute('role', 'treeitem')
    node.dataset.oaPluginPage = contribution.id
    node.tabIndex = 0
    node.onclick = () => {
      clear()
      node.setAttribute('aria-selected', 'true')
      content.dataset.oaSettingsPage = contribution.id
      heading.firstElementChild!.textContent = contribution.label
      try { selectedPage = contribution.mount(content) } catch { page.click() }
    }
    node.onkeydown = (event) => { if (event.key === 'Enter') node.click() }
    tree.append(node)
  }
  function refresh() {
    if (signal.aborted || selectedPage) return
    const doc = host.get()
    const defaults = doc.defaults ?? factory
    const item = doc.boards.find(board => board.canvas.id === selected)
    const mode = item?.canvas.mode ?? defaults.mode
    const bars = item ? appearance(item, doc) : defaults.bars
    function row(board?: Board) {
      const title = el('span', 'oa-design-name', el('span', '', board?.canvas.name ?? '默认'))
      if (board === active(doc)) title.append(el('em', '', '正在看'))
      const details = el('small', '', modeLabel(board?.canvas.mode ?? defaults.mode))
      if (board?.bars) details.append(' · ', el('i'), '边栏改过')
      const node = button(board?.canvas.name ?? '默认', () => { selected = board?.canvas.id; refresh() }, undefined, 'oa-design-row')
      const glyph = board ? square(board.canvas.color) : el('span', 'oa-design-default', icon('general/add', 12))
      node.replaceChildren(glyph, el('span', 'oa-design-words', title, details))
      node.setAttribute('aria-current', String(selected === board?.canvas.id))
      node.dataset.oaDesign = board?.canvas.id ?? 'oa:canvas.default'
      node.toggleAttribute('data-default', !board)
      return node
    }
    const list = el('div', 'oa-design-list', ...doc.boards.map(row))
    const left = el('div', 'oa-design-canvases', row(), el('h4', '', '画布'))
    if (doc.boards.length > 6) {
      const filter = el('input', 'oa-name-field')
      filter.placeholder = '找画布'
      filter.oninput = () => {
        list.replaceChildren(...doc.boards.filter(board => board.canvas.name.includes(filter.value.trim())).map(row))
        if (!list.childElementCount) list.append(el('p', '', '没有这张画布'))
      }
      left.append(filter)
    }
    left.append(list)
    function applyDefault(next: Design, label: string) {
      const prior = host.get()
      const current = { ...prior, defaults: next }
      host.set(current)
      refresh()
      toast(label, { label: '撤销', run() {
        if (host.get().defaults === next) host.set({ ...host.get(), defaults: prior.defaults })
        refresh()
      } })
    }
    const top = el('div', 'oa-design-heading', el('strong', '', item?.canvas.name ?? '默认'), el('span', 'oa-fill'))
    if (item && (item.bars || mode !== defaults.mode)) {
      top.append(button('设成默认', () => applyDefault({ mode, bars }, '设成默认了'), undefined, 'oa-choice'))
    }
    if (!item) {
      top.append(el('small', '', '新建的画布照它来'))
      if (doc.defaults) top.append(button('恢复成软件自带的', () => applyDefault(factory, '默认恢复成软件自带的了'), undefined, 'oa-choice'))
    }
    const select = el('select')
    select.setAttribute('aria-label', '画布模式')
    for (const option of modes) select.add(new Option(option.label, option.mode, false, mode === option.mode))
    select.onchange = () => {
      const option = modes.find(o => o.mode === select.value)
      if (option) void changeMode(host, selected, option.mode).then(refresh)
    }
    const modeRow = el('div', 'oa-design-mode', el('span', 'oa-fill', '画布模式', el('br'), el('small', '', descriptions[mode])), select)
    const following = doc.boards.filter(b => !b.bars).length
    const note = item ? item.bars ? '这张自己的摆法' : '跟着默认' : following + ' 张画布跟着它'
    const head = el('div', 'oa-design-heading', el('strong', '', '边栏图标'), el('small', '', note), el('span', 'oa-fill'))
    if (item) {
      head.append(button(item.hidden ? '显示出来' : '藏起来', () => {
        host.set(updateBoard(host.get(), item.canvas.id, board => ({ ...board, hidden: !board.hidden })))
        refresh()
      }, undefined, 'oa-choice'))
      if (item.bars) head.append(button('恢复成默认', () => {
        host.set(arrange(host.get(), item.canvas.id, host.get().defaults?.bars ?? factory.bars))
        refresh()
      }, undefined, 'oa-choice'))
    }
    const view = el('div', 'oa-editor-editor')
    editor(view, item, bars, (next) => {
      host.set(arrange(host.get(), selected, next))
      refresh()
    })
    const right = el('div', 'oa-design-design', top, modeRow, head, view)
    right.style.setProperty('--bar-editor-canvas', projectColorVar(projectColorOf(item?.canvas.color ?? 'purple')))
    content.replaceChildren(el('div', 'oa-design-page', left, right))
  }
  refresh()
}
