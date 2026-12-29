import { element as el, icon } from '@openatelier/frontend-ui-base'
import { barGridVariables } from './bar-grid.ts'
import {
  BAR_EDGES, BAR_NAMES as names, BAR_SEGMENTS, BUILTIN_BUTTONS as builtins, isSide, spotOf, withButtonAt, withoutButton,
  type BarLabel, type BarLayout,
} from './bar-layout.ts'
import { design, pictureContents, type DesignHost } from './design.ts'
import type { Board } from './layout.ts'
import type { SettingsHost } from './settings-nav.ts'

export type BarEditorHost = DesignHost & SettingsHost & { tileGlyph(): string }

/** The miniature bars and the palette of buttons in canvas settings. */
export function editBars(host: BarEditorHost, labels: ReadonlyMap<string, BarLabel>, layoutOf: (item: Board) => BarLayout) {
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
        const data = layout[edge][segment].filter(id => labels.has(id))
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
