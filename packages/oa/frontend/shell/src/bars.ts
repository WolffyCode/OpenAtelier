import { element as el, icon, menu, paletteVar, projectColorOf, projectColorVar, type MenuItem } from '@openatelier/frontend-ui-base'
import {
  BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_SEGMENTS, idsOn, spotOf, withButtonAt, withoutButton,
  type BarEdge, type BarSpot,
} from './bar-layout.ts'
import { BAR_GAP_PX, barGridVariables, CROSS_CUT_PX, PLAIN_BUTTON_PX, SIDE_CUT_PX } from './bar-grid.ts'
import { barDrag, isSide } from './bar-drag.ts'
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
        run: () => { if (!checked) place(id, { edge, segment, index: Number.POSITIVE_INFINITY }) },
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
            const other = [...target.querySelectorAll<HTMLElement>('[data-button]')].filter(n => n.dataset.button !== picked)
            const index = event.detail === 0 && event.type === 'click' ? other.length : other.filter((n) => {
              const r = n.getBoundingClientRect()
              return vertical ? event.clientY >= r.top + r.height / 2 : event.clientX >= r.left + r.width / 2
            }).length
            apply(withButtonAt(layout, picked, { edge, segment, index }))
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
    if (isSide(edge)) return [icon('canvas-default')]
    return [square(canvas.color), el('span', 'oa-cv-name', canvas.name), icon('general/chevronDown', 12)]
  }
  const drag = barDrag(root, area, {
    face: (id, edge) => id === ids.canvas ? canvasFace(edge) : [icon(labels.get(id)![1])],
    glyph: id => labels.get(id)![1],
    lifted: panels.close, place, released: () => draw(),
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
    const mark = host.mark()
    if (!mark) return
    const dot = el('i', 'oa-cv-buttonDot')
    dot.dataset.oaCanvasMark = mark
    selector.lastElementChild!.before(dot)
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
  function draw(force = false) {
    if (drag.isLifted()) return
    const { canvas, hidden } = board()
    labels.clear()
    for (const [id, item] of builtins) if (host.available(id)) labels.set(id, item)
    for (const extension of host.extensions()) labels.set(extension.id, [extension.label, extension.glyph, paletteVar(extension.color)])
    const bars = layoutOf(board())
    const max = canvas.cards.some(card => card.maximized)
    const next = JSON.stringify([canvas.id, canvas.name, canvas.color, canvas.mode,
      hidden, bars, max, [...labels.keys()], host.unread(), host.mark(), innerWidth, innerHeight])
    if (!force && next === stamp) return paintZoom()
    stamp = next
    zoomButton = undefined
    const opened = area.querySelector<HTMLElement>('[data-id][aria-expanded="true"]') ?? undefined
    area.replaceChildren()
    area.toggleAttribute('data-returning', wasMaximized && !max)
    wasMaximized = max
    for (const edge of BAR_EDGES) {
      const side = isSide(edge)
      const row = { start: visible(bars[edge].start), end: visible(bars[edge].end) }
      const displayed = !max && (edge === 'top' || (!hidden && idsOn(row).length > 0))
      css.setProperty('--oa-clip-' + edge, (displayed ? side ? SIDE_CUT_PX : CROSS_CUT_PX : 0) + 'px')
      if (edge === 'bottom') css.setProperty('--oa-bar-bottom', displayed ? '40px' : '0px')
      if (!displayed) continue
      const bar = el('div', edge === 'top' ? 'oa-bar-topRow' : 'oa-bar-bar oa-bar-' + edge)
      bar.dataset.bar = edge
      bar.oncontextmenu = event => context(event)
      area.append(bar)
      if (hidden) continue
      let canvasWidth: number | undefined
      if (!side && idsOn(row).includes(ids.canvas)) {
        paintCanvas(edge)
        bar.append(selector)
        canvasWidth = selector.offsetWidth
        selector.remove()
      }
      const more = folded(idsOn(row), side ? innerHeight - 88 : bar.clientWidth, canvasWidth)
      for (const segment of BAR_SEGMENTS) {
        const group = el('div', 'oa-bar-segment oa-bar-' + segment)
        group.dataset.segment = segment
        for (const id of row[segment]) if (!more.has(id)) group.append(control(id, edge, opened))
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
  return {
    draw, toggle, extra, edit,
    /** @returns Whether the button is on a bar of the shown canvas. */
    has: (id: string) => !!spotOf(layoutOf(board()), id),
    dispose() { window.removeEventListener('resize', resize); drag.dispose(); area.remove() },
  }
}
