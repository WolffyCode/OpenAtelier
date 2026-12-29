import { element as el, icon, menu, projectColorOf, projectColorVar, type MenuItem } from '@openatelier/frontend-ui-base'
import {
  BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_SEGMENTS, DEFAULT_BAR_LAYOUT, idsOn, spotOf, withButtonAt, withoutButton,
  type BarEdge, type BarLayout, type BarSpot,
} from './bar-layout.ts'
import { barGridVariables } from './bar-grid.ts'
import { button, square, type Panels } from './panel.ts'
import type { Board } from './layout.ts'

const labels = new Map<string, [string, string]>([
  [ids.settings, ['设置', 'general/settings']], [ids.notifications, ['通知中心', 'toolwindows/notifications']],
  [ids.sessions, ['会话', 'oi/toolwindows/agents']], [ids.newSession, ['新会话', 'session-new']],
  [ids.search, ['搜索', 'general/search']], [ids.zoom, ['缩放', 'image/fitContent']], [ids.minimap, ['小地图', 'general/layout']],
])
const names = { top: '顶栏', left: '左栏', right: '右栏', bottom: '底栏' }
const foldOrder: string[] = [ids.newSession, ids.settings, ids.sessions, ids.search, ids.minimap, ids.notifications, ids.zoom]

/** Folding affects only the visible projection. Hidden controls stay in the stored order. */
export function folded(row: string[], room: number, vertical: boolean) {
  const more = new Set<string>()
  const cost = () => row.reduce((n, id) => n + (more.has(id) ? 0 : id === ids.zoom && !vertical ? 62 : 34), more.size ? 34 : 0)
  for (const id of foldOrder) {
    if (cost() <= room + 6) break
    if (row.includes(id)) more.add(id)
  }
  return more
}

type BarHost = {
  board(): Board
  change(patch: Partial<Board>): void
  invoke(id: string, anchor: HTMLElement): void
  selector: HTMLElement
  panels: Panels
  mark(): 'action' | 'info' | undefined
  unread(): { count: number; attention: boolean }
}

export function bars(root: HTMLElement, host: BarHost) {
  const { selector, panels, board } = host
  const area = el('div', 'oa-bars')
  root.append(area)
  const css = document.documentElement.style
  for (const [key, value] of Object.entries(barGridVariables())) css.setProperty(key, value)
  function toggle() { host.change({ hidden: !board().hidden }) }
  function place(id: string, spot?: BarSpot) {
    host.change({ bars: spot ? withButtonAt(board().bars, id, spot) : withoutButton(board().bars, id) })
  }
  function wheel(id: string) {
    return BAR_EDGES.map(edge => ({ label: names[edge], children: BAR_SEGMENTS.map(segment => ({
      label: segment === 'start' ? '放在开头' : '放在末尾',
      run: () => place(id, { edge, segment, index: segment === 'start' ? 0 : 100 }),
    })) }))
  }
  function extra(): (MenuItem | null)[] {
    return [null, { label: board().hidden ? '显示边栏' : '隐藏边栏', shortcut: '⇧⌘\\', icon: 'general/hide', run: toggle },
      { label: '边栏图标设置…', icon: 'general/settings', run: edit }]
  }
  function context(event: MouseEvent, id?: string) {
    event.preventDefault()
    event.stopPropagation()
    const items: (MenuItem | null)[] = []
    if (id) items.push({ label: '移动到', children: wheel(id) },
      { label: '从边栏移除', icon: 'general/hide', run: () => place(id) })
    items.push({ label: '恢复默认布局', run: () => host.change({ bars: DEFAULT_BAR_LAYOUT }) }, ...extra())
    menu({ x: event.clientX, y: event.clientY, items })
  }
  function edit() {
    const initial = board()
    let layout: BarLayout = initial.bars
    const title = el('header', '', '边栏图标设置', button('关闭', panels.close, 'general/close'))
    const picture = el('div', 'oa-editor-picture')
    const controls = el('div', 'oa-constituents')
    const footer = el('footer', '', button('恢复默认布局', () => { layout = DEFAULT_BAR_LAYOUT; render() }),
      button('取消', panels.close), button('好了', () => {
        panels.close()
        if (initial.canvas.id === board().canvas.id) host.change({ bars: layout })
      }, undefined, 'oa-retry'))
    const box = el('section', 'oa-panel oa-editor-dialog', title, picture, controls, footer)
    picture.style.setProperty('--bar-editor-scale', '.85')
    picture.style.setProperty('--bar-editor-canvas', projectColorVar(projectColorOf(initial.canvas.color)))
    let dragged = ''
    function put(id: string, spot?: BarSpot) {
      layout = spot ? withButtonAt(layout, id, spot) : withoutButton(layout, id)
      render()
    }
    function item(id: string, small: boolean) {
      const [name, glyph] = labels.get(id)!
      const node = button(name, () => {
        const rect = node.getBoundingClientRect()
        const items: MenuItem[] = BAR_EDGES.map(edge => ({ label: names[edge], children: BAR_SEGMENTS.map(segment => ({
          label: segment === 'start' ? '放在开头' : '放在末尾',
          run: () => put(id, { edge, segment, index: segment === 'start' ? 0 : 100 }),
        })) }))
        if (spotOf(layout, id)) items.push({ label: '从边栏移除', run: () => put(id) })
        menu({ x: rect.left, y: rect.bottom, items })
      }, glyph, small ? 'oa-editor-icon' : '')
      if (!small) node.append(name)
      node.draggable = true
      node.ondragstart = () => { dragged = id }
      node.ondragend = () => { dragged = '' }
      node.setAttribute('aria-pressed', String(!!spotOf(layout, id)))
      return node
    }
    function render() {
      picture.replaceChildren(el('div', 'oa-editor-canvas', square(initial.canvas.color), initial.canvas.name))
      controls.replaceChildren(...Array.from(labels.keys(), id => item(id, false)))
      for (const edge of BAR_EDGES) {
        const bar = el('div', 'oa-editor-edge')
        bar.dataset.bar = edge
        for (const segment of BAR_SEGMENTS) {
          const ids = layout[edge][segment]
          const icons = el('div', 'oa-editor-icons', ...ids.map(id => item(id, true)))
          const target = el('div', 'oa-editor-place', icons)
          target.dataset.segment = segment
          target.toggleAttribute('data-empty', !ids.length)
          target.ondragover = (event) => { event.preventDefault(); target.dataset.hot = '' }
          target.ondragleave = () => { delete target.dataset.hot }
          target.ondrop = (event) => {
            event.preventDefault()
            if (dragged) put(dragged, { edge, segment, index: ids.length })
          }
          bar.append(target)
        }
        picture.append(bar)
      }
    }
    render()
    panels.open('oa:bars.editor', box)
  }
  let drag: AbortController | undefined
  function move(event: PointerEvent, node: HTMLElement, id: string) {
    if (event.button !== 0 || drag) return
    drag = new AbortController()
    const { signal } = drag
    let lifted: HTMLElement | undefined
    let target: BarSpot | undefined
    const marker = el('div', 'oa-bar-insertion')
    function finish() {
      drag?.abort()
      drag = undefined
    }
    signal.addEventListener('abort', () => {
      if (!lifted) return
      lifted.remove()
      marker.remove()
      node.style.opacity = ''
    })
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== event.pointerId) return
      const { clientX: x, clientY: y } = e
      if (!lifted) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < 4) return
        lifted = el('div', 'oa-bar-lifted', icon(labels.get(id)![1]))
        root.append(lifted, marker)
        node.style.opacity = '.25'
        node.addEventListener('click', (ev) => { ev.stopImmediatePropagation(); ev.preventDefault() }, { capture: true, once: true })
      }
      lifted.style.left = x + 'px'
      lifted.style.top = y + 'px'
      const edge = y < 46 ? 'top' : innerHeight - y < 46 ? 'bottom' : x < 50 ? 'left' : innerWidth - x < 50 ? 'right' : undefined
      marker.hidden = !edge
      if (!edge) { target = undefined; return }
      const side = edge === 'left' || edge === 'right'
      const point = side ? y : x
      const segment = point < (side ? innerHeight : innerWidth) / 2 ? 'start' : 'end'
      const neighbours = area.querySelectorAll<HTMLElement>('[data-bar="' + edge + '"] [data-segment="' + segment + '"] [data-id]')
      let index = 0
      for (const neighbour of neighbours) {
        if (neighbour.dataset.id === id) continue
        const rect = neighbour.getBoundingClientRect()
        if (point > (side ? rect.y + rect.height / 2 : rect.x + rect.width / 2)) index++
      }
      target = { edge, segment, index }
      marker.style.position = 'fixed'
      marker.style.zIndex = '9981'
      marker.dataset.edge = side ? 'side' : 'cross'
      marker.style.left = (side ? edge === 'left' ? 22 : innerWidth - 22 : x) + 'px'
      marker.style.top = (side ? y : edge === 'top' ? 20 : innerHeight - 20) + 'px'
    }, { signal })
    window.addEventListener('pointerup', (e) => {
      if (e.pointerId !== event.pointerId) return
      finish()
      if (target) place(id, target)
      else if (lifted) draw()
    }, { signal })
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { finish(); draw() } }, { signal })
    window.addEventListener('blur', finish, { signal })
    window.addEventListener('pointercancel', finish, { signal })
  }
  function control(id: string, side: boolean) {
    const [name, glyph] = labels.get(id)!
    const node = button(name, () => host.invoke(id, node), glyph)
    node.dataset.id = id
    if (id === ids.zoom) {
      const { camera, mode } = board().canvas
      node.className = 'oa-zoom-chip'
      node.toggleAttribute('data-side-bar', side)
      node.toggleAttribute('data-locked', mode !== 'free')
      node.replaceChildren(Math.round(camera.zoom * 100) + '%')
      if (mode !== 'free') node.prepend(icon('zoom-locked', 12))
    } else {
      node.dataset.oaBarIconButton = ''
      const unread = host.unread()
      if (id === ids.notifications && unread.count) {
        const badge = el('span', 'oa-bell-badge', unread.count > 99 ? '99+' : String(unread.count))
        badge.dataset.level = unread.attention ? 'action' : 'info'
        node.append(badge)
      }
    }
    node.oncontextmenu = e => context(e, id)
    node.onpointerdown = e => move(e, node, id)
    return node
  }
  let stamp = ''
  function draw(force = false) {
    const { canvas, bars, hidden } = board()
    const max = canvas.cards.some(card => card.maximized)
    const next = JSON.stringify([canvas.id, canvas.name, canvas.color, canvas.mode, canvas.camera.zoom,
      hidden, bars, max, host.unread(), host.mark(), innerWidth, innerHeight])
    if (!force && next === stamp) return
    stamp = next
    area.replaceChildren()
    selector.replaceChildren(square(canvas.color), el('span', 'oa-cv-name', canvas.name), icon('general/chevronDown', 14))
    selector.style.setProperty('--oa-square-color', projectColorVar(projectColorOf(canvas.color)))
    const mark = host.mark()
    if (mark) {
      const dot = el('i', 'oa-cv-buttonDot')
      dot.dataset.oaCanvasMark = mark
      selector.children[1]!.after(dot)
    }
    for (const edge of BAR_EDGES) {
      const side = edge === 'left' || edge === 'right'
      const row = bars[edge]
      const displayed = !max && (edge === 'top' || (!hidden && idsOn(row).length > 0))
      css.setProperty('--oa-clip-' + edge, (displayed ? side ? 40 : 38 : 0) + 'px')
      if (edge === 'bottom') css.setProperty('--oa-bar-bottom', displayed ? '40px' : '0px')
      if (!displayed) continue
      const bar = el('div', edge === 'top' ? 'oa-bar-topRow' : 'oa-bar-bar oa-bar-' + edge)
      bar.dataset.bar = edge
      if (edge === 'top') bar.append(selector)
      bar.oncontextmenu = event => context(event)
      area.append(bar)
      if (hidden) continue
      const more = folded(idsOn(row), side ? innerHeight - 88 : bar.clientWidth - selector.offsetWidth - 34, side)
      for (const segment of BAR_SEGMENTS) {
        const group = el('div', 'oa-bar-segment oa-bar-' + segment)
        group.dataset.segment = segment
        if (edge === 'top' && segment === 'start' && row.start.length) group.append(el('span', 'oa-bar-divider'))
        for (const id of row[segment]) if (!more.has(id)) group.append(control(id, side))
        if (segment === 'end' && more.size) {
          const overflow = button('更多', () => {
            const rect = overflow.getBoundingClientRect()
            menu({ x: rect.x, y: rect.bottom, items: Array.from(more, id => ({
              label: labels.get(id)![0], icon: labels.get(id)![1], run: () => host.invoke(id, overflow),
            })) })
          }, 'general/moreHorizontal', 'oa-bar-overflow')
          group.append(overflow)
        }
        bar.append(group)
      }
    }
  }
  const resize = () => draw(true)
  window.addEventListener('resize', resize)
  draw()
  return { draw, toggle, extra, edit, dispose() { window.removeEventListener('resize', resize); drag?.abort(); area.remove() } }
}
