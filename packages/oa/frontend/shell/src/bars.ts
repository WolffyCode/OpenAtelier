import { element as el, icon, menu, paletteVar, projectColorOf, projectColorVar, type MenuItem } from '@openatelier/frontend-ui-base'
import {
  BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_SEGMENTS, idsOn, isSide, spotOf, withButtonAt, withoutButton,
  type BarEdge, type BarLayout, type BarSpot,
} from './bar-layout.ts'
import { BAR_GAP_PX, barGridVariables, BOTTOM_BAR_PX, CROSS_CUT_PX, PLAIN_BUTTON_PX, SIDE_CUT_PX } from './bar-grid.ts'
import { barDrag } from './bar-drag.ts'
import { button, square } from './panel.ts'
import { shownPercent } from './zoom-menu.ts'
import type { Board, Layout } from './layout.ts'
import type { SettingsHost } from './settings-nav.ts'
import { appearance, arrange, design, pictureContents } from './design.ts'

const builtins = new Map<string, [string, string, string?]>([
  [ids.canvas, ['画布', 'canvas-default']],
  [ids.settings, ['设置', 'general/settings']], [ids.notifications, ['通知中心', 'toolwindows/notifications']],
  [ids.sessions, ['会话', 'oi/toolwindows/agents']], [ids.newSession, ['新会话', 'session-new']],
  [ids.search, ['搜索', 'general/search']], [ids.zoom, ['缩放', 'image/fitContent']], [ids.minimap, ['小地图', 'general/layout']],
])
const names = { top: '顶栏', left: '左栏', right: '右栏', bottom: '底栏' }
const foldOrder: string[] = [ids.newSession, ids.settings, ids.sessions, ids.search, ids.minimap, ids.notifications, ids.zoom, ids.canvas]

/**
 * Folding affects only the visible projection. Hidden controls stay in the stored order.
 * @param canvasWidth - the canvas button's, which shows a name on the top and bottom bars.
 */
export function folded(row: string[], room: number, canvasWidth = PLAIN_BUTTON_PX) {
  const more = new Set<string>()
  const widthOf = (id: string) => (id === ids.canvas ? canvasWidth : PLAIN_BUTTON_PX) + BAR_GAP_PX
  function cost() {
    const shown = row.filter(id => !more.has(id)).reduce((total, id) => total + widthOf(id), 0)
    return more.size ? shown + PLAIN_BUTTON_PX + BAR_GAP_PX : shown
  }
  for (const id of [...row.filter(id => !builtins.has(id)).reverse(), ...foldOrder]) {
    if (cost() <= room + 6) break
    if (row.includes(id)) more.add(id)
  }
  return more
}

type BarHost = SettingsHost & {
  available(id: string): boolean
  extensions(): { id: string; label: string; glyph: string; color: Parameters<typeof paletteVar>[0] }[]
  tileGlyph(): string
  board(): Board
  get(): Layout
  set(doc: Layout): void
  change(patch: Partial<Board>): void
  invoke(id: string, anchor: HTMLElement): void
  selector: HTMLElement
  mark(): 'action' | 'info' | undefined
  unread(): { count: number; attention: boolean }
}

export function bars(root: HTMLElement, host: BarHost) {
  const { selector, panels, board } = host
  const labels = new Map(builtins)
  const area = el('div', 'oa-bars')
  root.append(area)
  const css = document.documentElement.style
  for (const [key, value] of Object.entries(barGridVariables())) css.setProperty(key, value)
  function visible(row: readonly string[]) { return row.filter(id => labels.has(id)) }
  function layoutOf(item: Board) {
    const source = appearance(item, host.get())
    if (item.bars || host.get().defaults) return source
    const users = [...labels.keys()].filter(id => !builtins.has(id))
    return { ...source, right: { start: source.right.start, end: [...source.right.end, ...users] } }
  }
  function toggle() { host.change({ hidden: !board().hidden }) }
  function place(id: string, spot?: BarSpot) {
    const current = board()
    const layout = layoutOf(current)
    host.set(arrange(host.get(), current.canvas.id, spot ? withButtonAt(layout, id, spot) : withoutButton(layout, id)))
  }
  function wheel(id: string) {
    const at = spotOf(layoutOf(board()), id)
    return BAR_EDGES.flatMap(edge => BAR_SEGMENTS.map((segment) => {
      const vertical = isSide(edge)
      const location = vertical ? ['靠上', '靠下'] : ['靠左', '靠右']
      const checked = at?.edge === edge && at.segment === segment
      return {
        label: names[edge] + location[segment === 'start' ? 0 : 1], checked,
        run: () => { if (!checked) place(id, { edge, segment }) },
      }
    }))
  }
  function extra() {
    return [null, { label: board().hidden ? '显示边栏' : '隐藏边栏', icon: 'side-bar', run: toggle },
      { label: '画布设计…', icon: 'canvas-default', run: edit }] as const
  }
  function context(event: MouseEvent, id?: string) {
    event.preventDefault()
    event.stopPropagation()
    const items: (MenuItem | null)[] = []
    if (id) items.push({ label: '移到', icon: 'general/openInToolWindow', children: wheel(id) },
      { label: '从栏里拿掉', icon: 'general/close', run: () => place(id) }, null)
    const [, visibility, editor] = extra()
    items.push(editor, { label: '恢复成默认', icon: 'general/undo', run: () => host.change({ bars: undefined }) }, visibility)
    menu({ x: event.clientX, y: event.clientY, items })
  }
  function edit() {
    design(host, (container, selected, layout, apply) => {
      const picture = el('div', 'oa-editor-picture', pictureContents(host.tileGlyph(), selected))
      if (selected) layout = layoutOf(selected)
      const controls = el('div', 'oa-editor-tiles')
      const scale = 6 / 7
      picture.style.setProperty('--bar-editor-scale', String(scale))
      picture.toggleAttribute('data-hidden', !!selected?.hidden)
      for (const [key, value] of Object.entries(barGridVariables(scale))) picture.style.setProperty(key, value)
      const users = el('div', 'oa-editor-tiles')
      const list = el('div', 'oa-editor-list', el('h4', '', '系统插件'), controls,
        el('h4', '', '用户插件'), users)
      container.dataset.oaBarEditor = ''
      container.append(picture, list)
      let picked = ''
      function pick(id: string) {
        picked = id
        const placed = !!spotOf(layout, id)
        list.toggleAttribute('data-active', placed)
        container.querySelectorAll<HTMLElement>('[data-button]').forEach((node) => {
          node.setAttribute('aria-pressed', String(node.dataset.button === id))
        })
        picture.querySelectorAll<HTMLElement>('[data-segment]').forEach((node) => {
          node.toggleAttribute('data-active', !!picked)
          const target = node.querySelector('button')!
          target.tabIndex = picked ? 0 : -1
        })
      }
      function item(id: string, small: boolean) {
        const [name, glyph, color] = labels.get(id)!
        const placed = spotOf(layout, id)
        const node = el('button', small ? 'oa-editor-icon' : 'oa-editor-tile')
        if (color) node.style.color = color
        node.dataset.button = id
        node.title = name
        node.setAttribute('aria-label', name)
        node.setAttribute('aria-pressed', 'false')
        if (small) node.append(icon(glyph, 14))
        else {
          const face = el('span', 'oa-editor-square', icon(glyph))
          if (placed) {
            face.append(el('span', 'oa-editor-check', icon('actions/checked', 9)))
            node.dataset.placed = ''
          }
          node.append(face, el('span', 'oa-editor-name', name))
        }
        node.onclick = (event) => {
          if (small && picked && picked !== id) return
          event.stopPropagation()
          pick(picked === id ? '' : id)
        }
        node.draggable = true
        node.ondragstart = (event) => {
          pick(id)
          event.dataTransfer?.setData('text/plain', name)
        }
        node.ondragend = () => pick('')
        return node
      }
      function remove() {
        if (picked && spotOf(layout, picked)) apply(withoutButton(layout, picked))
      }
      list.onclick = remove
      list.ondragover = (event) => { if (picked) event.preventDefault() }
      list.ondrop = (event) => { event.preventDefault(); remove() }
      for (const id of labels.keys()) (builtins.has(id) ? controls : users).append(item(id, false))
      if (!users.childElementCount) users.replaceWith(el('div', 'oa-muted', '还没装用户插件'))
      for (const edge of BAR_EDGES) {
        const css = edge === 'top' ? 'oa-bar-topRow' : 'oa-bar-bar oa-bar-' + edge
        const bar = el('div', 'oa-editor-edge ' + css)
        bar.dataset.bar = edge
        for (const segment of BAR_SEGMENTS) {
          const data = visible(layout[edge][segment])
          const anchor = el('button', 'oa-editor-target')
          anchor.setAttribute('aria-label', names[edge] + (segment === 'start' ? '开头' : '末尾'))
          anchor.tabIndex = -1
          const target = el('div', 'oa-editor-place', anchor, el('div', 'oa-editor-icons', ...data.map(id => item(id, true))))
          target.dataset.segment = segment
          target.style.setProperty('--bar-editor-icons', String(data.length))
          target.toggleAttribute('data-empty', !data.length)
          const place = (event: MouseEvent) => {
            event.preventDefault()
            if (!picked) return
            const vertical = isSide(edge)
            const keyboard = event.type === 'click' && event.detail === 0
            const next = keyboard ? undefined : [...target.querySelectorAll<HTMLElement>('[data-button]')].find((button) => {
              if (button.dataset.button === picked) return false
              const r = button.getBoundingClientRect()
              return vertical ? event.clientY < r.top + r.height / 2 : event.clientX < r.left + r.width / 2
            })
            apply(withButtonAt(layout, picked, { edge, segment, before: next?.dataset.button }))
          }
          target.onclick = place
          target.ondragover = (event) => { if (picked) { event.preventDefault(); target.dataset.hot = '' } }
          target.ondragleave = () => { delete target.dataset.hot }
          target.ondrop = place
          bar.append(target)
        }
        picture.append(bar)
      }
      container.onkeydown = (event) => {
        if (!picked) return
        if (event.key === 'Escape') { event.preventDefault(); pick('') }
        else if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); remove() }
      }
    })
  }
  /** A drop-down with the name on the top and bottom bars, a line icon like the others on the side bars. */
  function canvasFace(edge: BarEdge): Node[] {
    const { canvas } = board()
    const face = isSide(edge) ? [] : [square(canvas.color), el('span', 'oa-cv-name', canvas.name)]
    const mark = host.mark()
    if (mark) {
      const dot = el('i', 'oa-cv-buttonDot')
      dot.dataset.oaCanvasMark = mark
      face.push(dot)
    }
    return [...face, isSide(edge) ? icon('canvas-default') : icon('general/chevronDown', 12)]
  }
  let project: (id?: string, spot?: BarSpot) => void
  const drag = barDrag(root, area, {
    preview: (id, spot) => project(id, spot),
    glyph: id => labels.get(id)![1],
    lifted: panels.close, place,
    released() { project(); draw() },
  })
  selector.dataset.id = ids.canvas
  selector.oncontextmenu = event => context(event, ids.canvas)
  selector.onpointerdown = event => drag.start(event, selector, ids.canvas)
  function paintCanvas(edge: BarEdge) {
    const { canvas } = board()
    const side = isSide(edge)
    selector.className = side ? '' : 'oa-cv-button'
    selector.toggleAttribute('data-oa-bar-icon-button', side)
    selector.title = '画布：' + canvas.name
    selector.setAttribute('aria-label', '画布：' + canvas.name)
    selector.style.setProperty('--oa-square-color', projectColorVar(projectColorOf(canvas.color)))
    selector.replaceChildren(...canvasFace(edge))
  }
  let zoomButton: HTMLElement | undefined
  /** The number changes many times in one zoom. The rest of the bars stays as it is. */
  function paintZoom() {
    if (!zoomButton) return
    const { canvas } = board()
    const percent = shownPercent(canvas)
    const isLocked = canvas.mode !== 'free'
    zoomButton.toggleAttribute('data-locked', isLocked)
    zoomButton.title = isLocked ? '只有无限画布能缩放' : '缩放 ' + percent + '%'
    zoomButton.setAttribute('aria-label', '缩放 ' + percent + '%')
    zoomButton.replaceChildren(el('span', 'oa-zoom-number', String(percent)))
  }
  function paintUnread(bell: HTMLElement) {
    const unread = host.unread()
    bell.querySelector('.oa-bell-badge')?.remove()
    if (!unread.count) return
    const badge = el('span', 'oa-bell-badge', unread.count > 99 ? '99+' : String(unread.count))
    badge.dataset.level = unread.attention ? 'action' : 'info'
    bell.append(badge)
  }
  function newControl(id: string) {
    const [name, glyph, color] = labels.get(id)!
    const node = button(name, () => host.invoke(id, node), glyph)
    if (color) node.style.color = color
    node.dataset.id = id
    node.dataset.oaBarIconButton = ''
    node.oncontextmenu = e => context(e, id)
    node.onpointerdown = e => drag.start(e, node, id)
    return node
  }
  /** @param opened - the button whose menu or panel is open. It outlives a rebuild, or pressing it again would not close them. */
  function control(id: string, edge: BarEdge, opened: HTMLElement | undefined) {
    if (id === ids.canvas) {
      paintCanvas(edge)
      return selector
    }
    const node = opened?.dataset.id === id ? opened : newControl(id)
    if (id === ids.notifications) paintUnread(node)
    if (id === ids.zoom) {
      zoomButton = node
      paintZoom()
    }
    return node
  }
  let stamp = ''
  let wasMaximized = false
  let canvasId: string | undefined
  function draw(force = false) {
    const { canvas, hidden } = board()
    if (canvasId !== canvas.id) drag.cancel()
    if (drag.isLifted()) return
    canvasId = canvas.id
    labels.clear()
    for (const [id, item] of builtins) if (host.available(id)) labels.set(id, item)
    for (const extension of host.extensions()) labels.set(extension.id, [extension.label, extension.glyph, paletteVar(extension.color)])
    const bars = layoutOf(board())
    const max = canvas.cards.some(card => card.maximized)
    const next = JSON.stringify([canvas.id, canvas.name, canvas.color, canvas.mode,
      hidden, bars, max, [...labels.keys()], host.unread(), host.mark(), innerWidth, innerHeight])
    if (!force && next === stamp) return paintZoom()
    stamp = next
    area.toggleAttribute('data-returning', wasMaximized && !max)
    wasMaximized = max
    zoomButton = undefined
    const opened = area.querySelector<HTMLElement>('[data-id][aria-expanded="true"]') ?? undefined
    area.replaceChildren()
    const edges = BAR_EDGES.map(edge => prepareBar(edge, bars, hidden, max, opened))
    project = (id, spot) => {
      const layout = id && spot ? withButtonAt(bars, id, spot) : bars
      const bottom = !max && !hidden && visible(idsOn(layout.bottom)).length > 0
      const height = bottom ? BOTTOM_BAR_PX + 'px' : '0px'
      // Moving a button changes the bars in the preview, not the size of the canvas under them.
      area.style.setProperty('--oa-bar-bottom', height)
      if (!id) css.setProperty('--oa-bar-bottom', height)
      for (const paint of edges) paint(layout, id, spot)
    }
    project()
  }
  /** Keep the pressed button mounted until release. Preview and drop use the same segments and folding. */
  function prepareBar(edge: BarEdge, bars: BarLayout, hidden: boolean, max: boolean, opened?: HTMLElement) {
    const side = isSide(edge)
    const hasButtons = visible(idsOn(bars[edge])).length > 0
    const displayed = !max && (edge === 'top' || (!hidden && hasButtons))
    css.setProperty('--oa-clip-' + edge, (displayed ? side ? SIDE_CUT_PX : CROSS_CUT_PX : 0) + 'px')
    const bar = el('div', edge === 'top' ? 'oa-bar-topRow' : 'oa-bar-bar oa-bar-' + edge)
    bar.dataset.bar = edge
    bar.oncontextmenu = event => context(event)
    if (displayed) area.append(bar)
    const groups = { start: el('div', 'oa-bar-segment oa-bar-start'), end: el('div', 'oa-bar-segment oa-bar-end') }
    const nodes = new Map<string, HTMLElement>()
    for (const segment of BAR_SEGMENTS) {
      const group = groups[segment]
      group.dataset.segment = segment
      bar.append(group)
      if (!displayed || hidden) continue
      for (const id of visible(bars[edge][segment])) {
        const node = control(id, edge, opened)
        node.hidden = false
        node.style.opacity = ''
        nodes.set(id, node)
        group.append(node)
      }
    }
    const canvasWidth = side ? undefined : nodes.get(ids.canvas)?.getBoundingClientRect().width
    const label = el('span', '', '放到' + names[edge])
    const slot = el('div', 'oa-bar-slot')
    let more = new Set<string>()
    const overflow = button('更多', () => {
      const rect = overflow.getBoundingClientRect()
      menu({ x: rect.x, y: rect.bottom, items: Array.from(more, id => ({
        label: labels.get(id)![0], icon: labels.get(id)![1], run: () => host.invoke(id, overflow),
      })) })
    }, 'general/moreHorizontal', 'oa-bar-overflow')
    return (layout: BarLayout, held?: string, spot?: BarSpot) => {
      if (hidden || max) return
      slot.remove()
      overflow.remove()
      const target = spot?.edge === edge
      if (!hasButtons) {
        bar.classList.toggle('oa-bar-dropFrame', !!held)
        bar.toggleAttribute('data-on', target)
        if (!held) {
          delete bar.dataset.oaDropFrame
          label.remove()
          if (!displayed) bar.remove()
          return
        }
        bar.dataset.oaDropFrame = edge
        if (!bar.isConnected) area.append(bar)
        bar.prepend(label)
      }
      for (const [id, node] of nodes) {
        node.hidden = held === id && !!spot
        node.style.opacity = held === id ? '.25' : ''
      }
      let width = canvasWidth
      if (held && target) {
        slot.replaceChildren(...(held === ids.canvas ? canvasFace(edge) : [icon(labels.get(held)![1])]))
        if (held === ids.canvas && !side) {
          bar.append(slot)
          width = slot.getBoundingClientRect().width
        }
      }
      more = folded(visible(idsOn(layout[edge])), side ? innerHeight - 88 : bar.clientWidth, width)
      if (more.size) {
        if (held && target && more.has(held)) {
          slot.replaceChildren(icon('general/moreHorizontal'))
          groups.end.append(slot)
        } else groups.end.append(overflow)
      }
      // A slot or an unfolded button is inserted before its next visible neighbour. Others stay put.
      for (const segment of BAR_SEGMENTS) {
        const group = groups[segment]
        let before: Element | null = segment === 'end' && more.size ? group.lastElementChild : null
        for (const id of visible(layout[edge][segment]).reverse()) {
          const node = target && id === held ? slot : nodes.get(id)!
          if (more.has(id)) {
            if (node !== slot) node.remove()
            continue
          }
          if (node.parentNode !== group) group.insertBefore(node, before)
          before = node
        }
      }
    }
  }
  const resize = () => draw(true)
  window.addEventListener('resize', resize)
  draw()
  return {
    draw, toggle, extra, edit,
    /** @returns Whether the button is on a bar of the shown canvas. */
    has: (id: string) => !!spotOf(layoutOf(board()), id),
    dispose() { window.removeEventListener('resize', resize); drag.dispose(); area.remove() },
  }
}
