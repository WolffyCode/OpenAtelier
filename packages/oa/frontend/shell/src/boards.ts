import {
  element as el, icon, menu, PROJECT_COLOR_NAMES, projectColorOf, projectColorVar, toast,
} from '@openatelier/frontend-ui-base'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { withMode } from './design.ts'
import { active, freshBoard, removeBoard, restoreBoard, updateBoard, type Board, type Layout } from './layout.ts'
import { button, square, type Panels, placeInward } from './panel.ts'

type Options = {
  unfinished(tab: TabRecord): readonly string[]
  get(): Layout
  set(doc: Layout): void
  tone(color: string): void
  shortcut(id: `oa:${string}`): string | undefined
  mark(id: string): 'action' | 'info' | undefined
  selector: HTMLElement
  panels: Panels
}

const colors = ['紫', '蓝', '青', '绿', '橙', '玫红', '金', '湖蓝', '橄榄']

export function boardMark(boards: readonly Board[], states: ReadonlyMap<string, string>) {
  let error = false
  for (const board of boards) {
    for (const card of board.canvas.cards) {
      for (const tab of card.tabs) {
        const status = states.get(tab.id)
        if (status === '等你批准') return 'action'
        if (status === '出错') error = true
      }
    }
  }
  return error ? 'info' : undefined
}

export function boardPicker({ get, set, tone, panels, selector, mark, shortcut, unfinished }: Options) {
  function finish(doc: Layout) {
    panels.close()
    set(doc)
    const flash = el('span', 'oa-cv-flash')
    flash.onanimationend = () => flash.remove()
    selector.append(flash)
  }
  function create(board = freshBoard(get().boards)) {
    const data = get()
    const made = withMode(board, data, data.defaultMode ?? board.canvas.mode)
    finish({ ...data, selected: made.canvas.id, boards: [...data.boards, made] })
  }
  function edit(item?: Board) {
    const board = item ?? freshBoard(get().boards)
    const { canvas } = board
    let color = canvas.color
    const swatches = el('div', 'oa-name-swatches')
    const header = el('header', 'oa-name-head')
    const colorName = el('div', 'oa-name-colorName')
    const input = el('input', 'oa-name-field')
    input.value = canvas.name
    input.maxLength = 128
    const duplicate = el('div', 'oa-name-duplicate', '已经有一张画布叫这个名字')
    const accept = button(item ? '好了' : '新建', save, undefined, 'oa-name-button oa-name-primary')
    const cancel = button('取消', panels.close, undefined, 'oa-name-button')
    cancel.append(el('kbd', '', 'Esc'))
    accept.append(el('kbd', '', '↩'))
    const body = el('div', 'oa-name-body', el('label', 'oa-name-label', '名字', input), duplicate, swatches, colorName)
    const box = el('div', 'oa-name-card', header, body, el('footer', 'oa-name-foot', cancel, accept))
    function save() {
      const name = input.value.trim()
      if (!name) return
      if (!item) return create({ ...board, canvas: { ...canvas, color, name } })
      panels.close()
      // Another window may have changed the other one meanwhile.
      const edited = { ...(name !== canvas.name && { name }), ...(color !== canvas.color && { color }) }
      set(updateBoard(get(), canvas.id, b => ({ ...b, canvas: { ...b.canvas, ...edited } })))
    }
    function show(hue: string) {
      header.replaceChildren(square(hue, 22), item ? '改画布' : '新建画布')
      if (canvas.id === get().selected) tone(hue)
      colorName.textContent = colors[PROJECT_COLOR_NAMES.indexOf(projectColorOf(hue))] + ' · 指着就预览，点了才算'
      for (const node of swatches.children) node.setAttribute('aria-checked', String(node.getAttribute('data-color') === color))
    }
    for (const [i, hue] of PROJECT_COLOR_NAMES.entries()) {
      const tile = button(colors[i]!, () => { color = hue; show(hue) }, undefined, 'oa-name-swatch')
      tile.setAttribute('role', 'radio')
      tile.textContent = ''
      tile.dataset.color = hue
      tile.style.setProperty('--oa-swatch-color', projectColorVar(hue))
      tile.onpointerenter = () => { tile.dataset.pointed = ''; show(hue) }
      tile.onpointerleave = () => { delete tile.dataset.pointed; show(color) }
      swatches.append(tile)
    }
    function validate() {
      accept.disabled = !input.value.trim()
      duplicate.hidden = !get().boards.some(b => b.canvas.id !== canvas.id && b.canvas.name === input.value.trim())
    }
    input.oninput = validate
    input.onkeydown = (event) => {
      if (!event.isComposing && event.key === 'Enter') { event.preventDefault(); save() }
    }
    panels.open('oa:canvas.naming', box, undefined, () => tone(active(get()).canvas.color))
    validate()
    show(color)
    input.focus()
    if (!item) input.select()
    else input.setSelectionRange(input.value.length, input.value.length)
  }

  function remove(board: Board) {
    const { id, name, cards } = board.canvas
    if (id === get().primary) return toast('『' + name + '』是默认画布，不能删｜能改名、改颜色', undefined, 2200)
    const warnings = cards.flatMap(card => card.tabs.flatMap(unfinished))
    const accept = button('删除', () => {
      panels.close()
      set(removeBoard(get(), id))
    }, undefined, 'oa-name-button')
    accept.style.color = 'var(--oa-danger-soft-fg)'
    const box = el('section', 'oa-name-card', el('header', 'oa-name-head', '删除画布『' + name + '』？'),
      el('div', 'oa-name-body', '会挪进『最近删除的画布』，随时能找回。',
        el('div', '', '上面的 ' + cards.length + ' 张卡跟着画布一起收起来；会话不会停，别的画布上的卡不受影响。'),
        ...warnings.map(text => el('div', '', text))),
      el('footer', 'oa-name-foot', button('取消', panels.close, undefined, 'oa-name-button'), accept))
    box.style.width = 'min(420px, 100vw - 16px)'
    panels.open('oa:canvas.remove', box)
  }

  let refreshMarks: (() => void) | undefined
  function list(trash = false, highlighted = get().selected) {
    const doc = get()
    const group = el('div', 'oa-cv-list')
    const head = trash ? button('最近删除的画布', () => list(), undefined, 'oa-cv-back')
      : el('div', 'oa-cv-head', '画布', el('span', 'oa-cv-headKeys', '切换画布 ' + shortcut('oa:canvas.switch')))
    if (trash) head.prepend(icon('general/chevronLeft'))
    const page = el('div', 'oa-cv-page', head, group)
    const box = el('section', 'oa-cv-menu', page)
    const choices = trash ? doc.deleted.map(item => item.board) : doc.boards
    let selected = Math.max(0, choices.findIndex(item => item.canvas.id === highlighted))
    const rows: HTMLElement[] = []
    const dots = new Map<string, HTMLElement>()
    function highlight(index: number) {
      selected = (index + rows.length) % rows.length
      rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === selected)))
      rows[selected]?.scrollIntoView({ block: 'nearest' })
    }
    function move(from: number, to: number) {
      if (trash || from === to || to < 0 || to >= choices.length) return
      // Another window may have changed the canvases since the list opened. Move by identity, not by place in the list.
      const boards = get().boards.slice()
      const placeOf = (board: Board) => boards.findIndex(item => item.canvas.id === board.canvas.id)
      const start = placeOf(choices[from]!)
      const end = placeOf(choices[to]!)
      if (start < 0 || end < 0) return list()
      const [moving] = boards.splice(start, 1)
      boards.splice(end, 0, moving!)
      set({ ...get(), boards })
      list(false, moving!.canvas.id)
    }
    function choose(board: Board) {
      if (trash) return finish(restoreBoard(get(), board.canvas.id))
      panels.close()
      set({ ...get(), selected: board.canvas.id })
    }
    let moving = -1
    for (const [index, board] of choices.entries()) {
      const { id, name, cards, color } = board.canvas
      const title = el('div', 'oa-cv-rowName', el('span', 'oa-cv-rowTitle', name))
      if (id === doc.primary) title.append(el('span', 'oa-cv-defaultTag', '默认'))
      const right = el('div', 'oa-cv-rowEnd')
      if (!trash) dots.set(id, right)
      const tail = trash ? ' · ' + new Date(doc.deleted[index]!.time).toLocaleDateString() + ' 删除' : ''
      const detail = el('small', '', cards.length + ' 张卡' + tail)
      const row = el('div', 'oa-cv-row', square(color, 24), el('div', 'oa-cv-rowText', title, detail), right)
      row.setAttribute('role', 'option')
      row.onclick = () => choose(board)
      row.onpointerenter = () => highlight(index)
      if (trash) {
        row.dataset.deleted = ''
        right.append(el('span', 'oa-cv-restore', '找回'))
      } else {
        if (id === doc.selected) { row.dataset.shown = ''; right.append(icon('actions/checked')) }
        const actions = (event: MouseEvent) => {
          event.preventDefault()
          event.stopPropagation()
          const rect = row.getBoundingClientRect()
          const primary = id === doc.primary
          menu({ x: rect.right, y: rect.top, items: [
            { label: '改名字和颜色…', icon: 'general/edit', run: () => edit(board) }, null,
            { label: '删除画布…', disabled: primary, note: primary ? '默认画布不能删' : '会先问',
              icon: 'general/delete', danger: true, run: () => remove(board) },
          ] })
        }
        row.oncontextmenu = actions
        const more = button('更多', () => {}, 'general/moreHorizontal', 'oa-cv-more')
        more.onclick = actions
        right.append(more)
        row.draggable = true
        row.ondragstart = (event) => {
          moving = index
          row.dataset.dragged = ''
          event.dataTransfer?.setData('text/plain', name)
        }
        row.ondragend = () => { moving = -1; delete row.dataset.dragged }
        row.ondragover = (event) => {
          if (moving < 0) return
          event.preventDefault()
          row.style.boxShadow = 'inset 0 ' + (moving > index ? 2 : -2) + 'px var(--oa-guide)'
          row.scrollIntoView({ block: 'nearest' })
        }
        row.ondragleave = () => { row.style.boxShadow = '' }
        row.ondrop = (event) => { event.preventDefault(); if (moving >= 0) move(moving, index) }
      }
      rows.push(row)
      group.append(row)
    }
    if (!trash) {
      const add = button('新建画布…', () => edit(), undefined, 'oa-cv-action')
      add.prepend(icon('general/add'))
      add.append(el('span', 'oa-cv-note', '起名、挑颜色'))
      page.append(el('div', 'oa-cv-separator'), add)
      if (doc.deleted.length) {
        const deleted = button('最近删除的画布', () => list(true), undefined, 'oa-cv-action')
        deleted.prepend(icon('general/delete'))
        deleted.append(el('span', 'oa-cv-note', String(doc.deleted.length), icon('general/chevronRight')))
        page.append(deleted)
      }
    }
    box.onkeydown = (event) => {
      if (event.key === 'Escape' && trash) { event.preventDefault(); list(); return }
      if (event.key === 'Enter' && event.target === box && choices[selected]) choose(choices[selected]!)
      else if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyJ') highlight(selected + 1)
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const index = selected + (event.key === 'ArrowDown' ? 1 : -1)
        if (event.altKey) move(selected, index)
        else highlight(index)
      } else return
      event.preventDefault()
    }
    const signal = panels.open('oa:canvas.list', box, selector, () => { refreshMarks = undefined })
    refreshMarks = () => {
      for (const [id, right] of dots) {
        const status = mark(id)
        const dot = right.querySelector<HTMLElement>('.oa-cv-rowDot')
        if (!status) { dot?.remove(); continue }
        const node = dot ?? el('i', 'oa-cv-rowDot')
        node.dataset.oaCanvasMark = status
        if (!dot) right.prepend(node)
      }
    }
    refreshMarks()
    const place = () => placeInward(box, selector)
    place()
    window.addEventListener('resize', place, { signal })
    highlight(selected)
  }

  return { list, create, edit, remove, refreshMarks: () => refreshMarks?.() }
}
