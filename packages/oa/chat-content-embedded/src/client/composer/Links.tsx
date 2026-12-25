/** Picker geometry in unscaled CSS pixels, shared by the workspace and model pickers. */
import { useLayoutEffect, useRef, useState } from 'react'
import css from './Links.module.css'

const EDGE = 8
const PULL = 0.6
const FADE = 20
type Endpoint = { x: number; y: number }
type Line = { from: Endpoint; to: Endpoint; key: string }

function geometry(root: HTMLElement, lists: HTMLElement[]) {
  const bounds = root.getBoundingClientRect()
  const scale = bounds.width / root.offsetWidth
  if (!scale) return []
  const columns = lists.map((list) => {
    const box = list.getBoundingClientRect()
    const below = list.scrollHeight - list.scrollTop - list.clientHeight
    list.style.setProperty('--fade-top', String(Math.min(FADE, list.scrollTop)) + 'px')
    list.style.setProperty('--fade-bottom', String(Math.min(FADE, Math.max(0, below))) + 'px')
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[aria-current]')).flatMap((item) => {
      const rect = item.getBoundingClientRect()
      const y = rect.top + rect.height / 2
      if (y < box.top + EDGE * scale || y > box.bottom - EDGE * scale) return []
      return [{ y: (y - bounds.top) / scale, selected: item.getAttribute('aria-current') === 'true' }]
    })
    return { rows, left: (box.left - bounds.left) / scale, right: (box.right - bounds.left) / scale }
  })
  const lines: Line[] = []
  for (const [index, left] of columns.entries()) {
    const selected = left.rows.find(item => item.selected)
    const right = columns[index + 1]
    // In a narrow card the last column stands below the others.
    if (!selected || !right || right.left < left.right) continue
    const row = right.rows.find(item => item.selected)
    if (row) lines.push({ from: { x: left.right, y: selected.y }, to: { x: right.left, y: row.y }, key: String(index) })
  }
  return lines
}

/**
 * Measure the rendered rows as the user browses, resizes or scrolls.
 * @param props - current selection or query, which changes row geometry.
 * @returns the visible links, in the coordinate space of the grid.
 */
export function Links({ selection }: { selection: unknown }) {
  const ref = useRef<SVGSVGElement>(null)
  const [lines, setLines] = useState<Line[]>([])
  useLayoutEffect(() => {
    const grid = ref.current?.parentElement
    if (!grid) return
    const lists = Array.from(grid.querySelectorAll<HTMLElement>('[data-list]'))
    const measure = () => { setLines(geometry(grid, lists)) }
    const resize = new ResizeObserver(measure)
    for (const list of lists) {
      const item = list.querySelector<HTMLElement>('[aria-current=true]')
      if (item) {
        const bounds = list.getBoundingClientRect()
        const rect = item.getBoundingClientRect()
        if (rect.top < bounds.top || rect.bottom > bounds.bottom) item.scrollIntoView({ block: 'nearest' })
      }
      list.addEventListener('scroll', measure)
      resize.observe(list)
    }
    measure()
    return () => {
      resize.disconnect()
      for (const list of lists) list.removeEventListener('scroll', measure)
    }
  }, [selection])
  return <svg ref={ref} className={css.links} aria-hidden="true">
    {lines.map(({ from, to, key }) => {
      const pull = (to.x - from.x) * PULL
      const d = ['M', from.x, from.y, 'C', from.x + pull, from.y, to.x - pull, to.y, to.x, to.y].join(' ')
      return <path key={key} d={d} />
    })}
  </svg>
}
