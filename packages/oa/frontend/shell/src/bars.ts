import { element as el, icon, menu, paletteVar, projectColorOf, projectColorVar, type MenuItem } from '@openatelier/frontend-ui-base'
import {
  BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_NAMES as names, BAR_SEGMENTS, BUILTIN_BUTTONS as builtins,
  idsOn, isSide, isUserButton, placeName, spotOf, withButtonAt, withoutButton,
  type BarEdge, type BarLayout, type BarRow, type BarSpot,
} from './bar-layout.ts'
import { BAR_GAP_PX, barGridVariables, BOTTOM_BAR_PX, CROSS_BAR_END_PX, CROSS_CUT_PX, PLAIN_BUTTON_PX, SIDE_CUT_PX } from './bar-grid.ts'
import { barDrag } from './bar-drag.ts'
import { button, square, type Panels } from './panel.ts'
import { shownPercent } from './zoom-menu.ts'
import type { Board } from './layout.ts'
import { appearance, arrange, type DesignHost } from './design.ts'
import type { BarsForEditor } from './design/page-model.ts'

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

/** The length of a side bar, between the top row and the bottom bar with some air. */
const sideRoom = () => innerHeight - 88

interface BarContribution { id: string; label: string; glyph: string; color: Parameters<typeof paletteVar>[0] }
type BarHost = DesignHost & {
  available(id: string): boolean
  /** What a new card can hold. Each has a button that opens one, on no bar until the user puts it there. */
  kinds(): BarContribution[]
  extensions(): BarContribution[]
  board(): Board
  change(patch: Partial<Board>): void
  invoke(id: string, anchor: HTMLElement): void
  /** Open the settings page of the canvases. */
  edit(): void
  panels: Panels
  selector: HTMLElement
  mark(): 'action' | 'info' | undefined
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
    if (item.bars || host.get().defaultBars) return source
    const users = host.extensions().map(({ id }) => id)
    return { ...source, right: { start: source.right.start, end: [...source.right.end, ...users] } }
  }
  /** What each bar of this window has no room for. */
  function foldedIn(layout: BarLayout) {
    const canvasWidth = selector.classList.contains('oa-cv-button') ? selector.getBoundingClientRect().width : undefined
    function on(edge: BarEdge): ReadonlySet<string> {
      const row = visible(idsOn(layout[edge]))
      if (isSide(edge)) return folded(row, sideRoom())
      const drawn = area.querySelector(`[data-bar="${edge}"]`)
      return folded(row, drawn?.clientWidth ?? innerWidth - 2 * CROSS_BAR_END_PX, canvasWidth)
    }
    return { top: on('top'), left: on('left'), right: on('right'), bottom: on('bottom') }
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
      const checked = at?.edge === edge && at.segment === segment
      return {
        label: placeName(edge, segment), checked,
        run: () => { if (!checked) place(id, { edge, segment }) },
      }
    }))
  }
  function extra() {
    return [null, { label: board().hidden ? '显示边栏' : '隐藏边栏', icon: 'side-bar', run: toggle },
      { label: '画布设计…', icon: 'canvas-default', run: host.edit }] as const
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
  // Gear.tsx from OpenAtelier 7875abbc, packages/oa/settings. Copyright (c) 2026 DeepSeek and WolffyCode. MIT.
  let gear: HTMLElement | undefined
  let gearTitle: string | undefined
  const dot = el('span', 'oa-gearMark')
  dot.setAttribute('aria-hidden', 'true')
  function markSettings(title: string | undefined) {
    gearTitle = title
    if (!gear) return
    const name = builtins.get(ids.settings)![0]
    gear.setAttribute('aria-label', title === undefined ? name : name + ', ' + title)
    if (title === undefined) dot.remove()
    else gear.append(dot)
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
    if (id === ids.settings) {
      gear = node
      markSettings(gearTitle)
    }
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
    const label = ({ id, label, glyph, color }: BarContribution) => labels.set(id, [label, glyph, paletteVar(color)])
    const kinds = host.kinds()
    kinds.filter(({ id }) => !isUserButton(id)).forEach(label)
    for (const [id, item] of builtins) if (host.available(id)) labels.set(id, item)
    for (const item of [...kinds.filter(({ id }) => isUserButton(id)), ...host.extensions()]) label(item)
    const bars = layoutOf(board())
    const max = canvas.cards.some(card => card.maximized)
    const next = JSON.stringify([canvas.id, canvas.name, canvas.color, canvas.mode,
      hidden, bars, max, [...labels.keys()], host.mark(), innerWidth, innerHeight])
    if (!force && next === stamp) return paintZoom()
    stamp = next
    area.toggleAttribute('data-returning', wasMaximized && !max)
    wasMaximized = max
    gear = undefined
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
    function emptyFrame(lifted: boolean, target: boolean) {
      bar.classList.toggle('oa-bar-dropFrame', lifted)
      bar.toggleAttribute('data-on', target)
      if (!lifted) {
        delete bar.dataset.oaDropFrame
        label.remove()
        if (!displayed) bar.remove()
        return
      }
      bar.dataset.oaDropFrame = edge
      if (!bar.isConnected) area.append(bar)
      bar.prepend(label)
    }
    const slot = el('div', 'oa-bar-slot')
    let more = new Set<string>()
    const overflow = button('更多', () => {
      const rect = overflow.getBoundingClientRect()
      menu({ x: rect.x, y: rect.bottom, items: Array.from(more, id => ({
        label: labels.get(id)![0], icon: labels.get(id)![1], run: () => host.invoke(id, overflow),
      })) })
    }, 'general/moreHorizontal', 'oa-bar-overflow')
    function fitButtons(row: BarRow, width: number | undefined, preview?: string) {
      more = folded(visible(idsOn(row)), side ? sideRoom() : bar.clientWidth, width)
      if (more.size) {
        if (preview && more.has(preview)) {
          slot.replaceChildren(icon('general/moreHorizontal'))
          groups.end.append(slot)
        } else groups.end.append(overflow)
      }
      // A slot or an unfolded button is inserted before its next visible neighbour. Others stay put.
      for (const segment of BAR_SEGMENTS) {
        const group = groups[segment]
        let before: Element | null = segment === 'end' && more.size ? group.lastElementChild : null
        for (const id of visible(row[segment]).reverse()) {
          const node = id === preview ? slot : nodes.get(id)!
          if (more.has(id)) {
            if (node !== slot) node.remove()
            continue
          }
          if (node.parentNode !== group) group.insertBefore(node, before)
          before = node
        }
      }
    }
    return (layout: BarLayout, held?: string, spot?: BarSpot) => {
      if (hidden || max) return
      slot.remove()
      overflow.remove()
      const target = spot?.edge === edge
      if (!hasButtons) {
        emptyFrame(!!held, target)
        if (!held) return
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
      fitButtons(layout[edge], width, target ? held : undefined)
    }
  }
  const resize = () => draw(true)
  window.addEventListener('resize', resize)
  draw()
  return {
    draw, toggle, extra, markSettings,
    forEditor: { labels, layoutOf, foldedIn } satisfies BarsForEditor,
    /** @returns Whether the button is on a bar of the shown canvas. */
    has: (id: string) => !!spotOf(layoutOf(board()), id),
    dispose() { window.removeEventListener('resize', resize); drag.dispose(); area.remove() },
  }
}
