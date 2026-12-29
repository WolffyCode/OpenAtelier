import { element as el, icon, menu, paletteVar, projectColorOf, projectColorVar, type MenuItem } from '@openatelier/frontend-ui-base'
import {
  BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_SEGMENTS, idsOn, spotOf, withButtonAt, withoutButton,
  type BarEdge, type BarSpot,
} from './bar-layout.ts'
import { barGridVariables, COLUMN_MIDDLE_PX, CROSS_CUT_PX, SIDE_CUT_PX } from './bar-grid.ts'
import { button, square } from './panel.ts'
import { shownPercent } from './zoom-menu.ts'
import type { Board, Layout } from './layout.ts'
import type { SettingsHost } from './settings-nav.ts'
import { appearance, arrange, design, pictureContents } from './design.ts'

const builtins = new Map<string, [string, string, string?]>([
  [ids.settings, ['设置', 'general/settings']], [ids.notifications, ['通知中心', 'toolwindows/notifications']],
  [ids.sessions, ['会话', 'oi/toolwindows/agents']], [ids.newSession, ['新会话', 'session-new']],
  [ids.search, ['搜索', 'general/search']], [ids.zoom, ['缩放', 'image/fitContent']], [ids.minimap, ['小地图', 'general/layout']],
])
const names = { top: '顶栏', left: '左栏', right: '右栏', bottom: '底栏' }
const foldOrder: string[] = [ids.newSession, ids.settings, ids.sessions, ids.search, ids.minimap, ids.notifications, ids.zoom]

/** Folding affects only the visible projection. Hidden controls stay in the stored order. */
export function folded(row: string[], room: number) {
  const more = new Set<string>()
  const cost = () => row.reduce((n, id) => n + (more.has(id) ? 0 : 34), more.size ? 34 : 0)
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
      const vertical = edge === 'left' || edge === 'right'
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
            const vertical = edge === 'left' || edge === 'right'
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
      marker.style.left = (side ? edge === 'left' ? COLUMN_MIDDLE_PX : innerWidth - COLUMN_MIDDLE_PX : x) + 'px'
      marker.style.top = (side ? y : edge === 'top' ? 20 : innerHeight - 20) + 'px'
    }, { signal })
    window.addEventListener('pointerup', (e) => {
      if (e.pointerId !== event.pointerId) return
      finish()
      if (target) place(id, target)
      else if (lifted) draw(true)
    }, { signal })
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { finish(); draw(true) } }, { signal })
    window.addEventListener('blur', finish, { signal })
    window.addEventListener('pointercancel', finish, { signal })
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
    node.onpointerdown = e => move(e, node, id)
    return node
  }
  /** @param opened - the button whose menu or panel is open. It outlives a rebuild, or pressing it again would not close them. */
  function control(id: string, opened: HTMLElement | undefined) {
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
      const row = { start: visible(bars[edge].start), end: visible(bars[edge].end) }
      const displayed = !max && (edge === 'top' || (!hidden && idsOn(row).length > 0))
      css.setProperty('--oa-clip-' + edge, (displayed ? side ? SIDE_CUT_PX : CROSS_CUT_PX : 0) + 'px')
      if (edge === 'bottom') css.setProperty('--oa-bar-bottom', displayed ? '40px' : '0px')
      if (!displayed) continue
      const bar = el('div', edge === 'top' ? 'oa-bar-topRow' : 'oa-bar-bar oa-bar-' + edge)
      bar.dataset.bar = edge
      if (edge === 'top') bar.append(selector)
      bar.oncontextmenu = event => context(event)
      area.append(bar)
      if (hidden) continue
      const more = folded(idsOn(row), side ? innerHeight - 88 : bar.clientWidth - (edge === 'top' ? selector.offsetWidth + 34 : 0))
      for (const segment of BAR_SEGMENTS) {
        const group = el('div', 'oa-bar-segment oa-bar-' + segment)
        group.dataset.segment = segment
        if (edge === 'top' && segment === 'start' && row.start.length) group.append(el('span', 'oa-bar-divider'))
        for (const id of row[segment]) if (!more.has(id)) group.append(control(id, opened))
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
