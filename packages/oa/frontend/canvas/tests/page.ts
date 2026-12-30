/** The canvas as the shell mounts it, with tabs that hold what a user can lose: typed text, a caret and a scroll position. */
import { confirm, installStyle, menu, Shortcuts, theme } from '@openatelier/frontend-ui-base'
import { createCanvas, mountCanvas, type CanvasController, type CanvasRecord } from '../src/index.ts'

interface Scene {
  controller: CanvasController
  /** What the shell would have stored. */
  saved: CanvasRecord
  writes: number
  /** The drag notices and disposals the tabs received. */
  notices: string[]
  /** The zooms and the showing and hiding of the tabs, in order. */
  shows: string[]
  /** How often the content of each tab was laid out at another size. */
  layouts: Record<string, number>
  /** Let the tabs of the kind `oa:late` show their content. */
  arrive(): void
  sync(change: Partial<CanvasRecord>): void
  maximize(id: string, isMaximized: boolean): void
}
declare global {
  interface Window {
    scene: Scene
    openScene(isMinimapFollowing?: boolean, focus?: string): void
    openFieldMenu(): void
    openCovered(cover: 'menu' | 'dialog'): void
    openChoices(): void
  }
}

const tab = (id: string) => ({ id, kind: 'oa:sample' as const, name: id })

/** Card A holds the tabs a1 and a2; card B holds b1. */
const board: CanvasRecord = {
  ...createCanvas('画布'),
  cards: [
    { id: 'A', x: 80, y: 80, w: 480, h: 360, z: 1, selected: 'a1', tabs: [tab('a1'), tab('a2')] },
    { id: 'B', x: 640, y: 300, w: 420, h: 320, z: 2, selected: 'b1', tabs: [tab('b1')] },
  ],
}

function content(id: string) {
  const text = document.createElement('textarea')
  text.value = '打了一半的字'
  text.style.height = '60px'
  const list = document.createElement('div')
  list.className = 'list'
  list.style.cssText = 'height:100px;overflow:auto'
  list.append(document.createElement('div'))
  list.firstElementChild!.setAttribute('style', 'height:3000px')
  const box = document.createElement('div')
  box.dataset.sample = id
  box.style.flex = '1'
  box.append(text, list)
  return box
}

window.openScene = (isMinimapFollowing = false, focus) => {
  installStyle(theme)
  const root = document.createElement('div')
  document.body.append(root)
  // The shell keeps its bars around the canvas until a card is maximized.
  const place = (isMaximized: boolean) => { root.style.cssText = 'position:fixed;inset:' + (isMaximized ? '0' : '40px 30px 40px 0') }
  place(false)
  const notices: string[] = []
  const shows: string[] = []
  const layouts: Record<string, number> = {}
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const id = (target as HTMLElement).dataset.sample!
      layouts[id] = (layouts[id] ?? 0) + 1
    }
  })
  const waiting: (() => void)[] = []
  const opened = focus ? { ...board, focus } : board
  const controller = mountCanvas(root, {
    minimapFollows: () => isMinimapFollowing,
    canvas: opened, tiles: [{ kind: 'oa:sample', label: '样品', glyph: 'g-chat', color: 'sky' }], history() { /* No history here. */ }, unfinished: () => [],
    change(next) { scene.writes++; scene.saved = next; controller.sync(next) },
    mount(host, record, events) {
      const box = content(record.id)
      host.append(box)
      sizes.observe(box)
      const note = (event: string) => () => { notices.push(event + ' ' + record.id + ' ' + String(Math.round(host.getBoundingClientRect().width))) }
      if (record.kind === 'oa:late') {
        events.unavailable?.({ kind: 'failed' })
        waiting.push(() => { events.unavailable?.() })
      }
      // One kind keeps nothing while it is hidden, and draws nothing new during a drag, as the terminal.
      const isThrifty = record.kind === 'oa:thrifty'
      const text = box.querySelector('textarea')!
      let isShown = false
      let isDragged = false
      const drawThrifty = () => {
        if (!isThrifty || isDragged) return
        if (!isShown) text.remove()
        else if (!text.isConnected) box.prepend(text)
      }
      return {
        // One kind of tab has nothing that takes the caret.
        ...(record.kind !== 'oa:still' && { focus: () => { text.focus({ preventScroll: true }) } }),
        onShow: () => { shows.push(record.id + ' show'); isShown = true; drawThrifty() },
        onHide: () => { shows.push(record.id + ' hide'); isShown = false; drawThrifty() },
        onZoom: (zoom) => { shows.push(record.id + ' ' + String(zoom)) },
        onDragStart: () => { note('start')(); isDragged = true },
        onDragEnd: () => { note('end')(); isDragged = false; drawThrifty() },
        dispose: () => { notices.push('dispose ' + record.id) },
      }
    },
  })
  // The shell binds this key to the window.
  const keys = new Shortcuts(true)
  keys.register({ id: 'oa:card.maximize', key: { code: 'Enter', shift: true }, run: () => { controller.command('maximize') } })
  keys.listen()
  const scene: Scene = {
    controller, saved: opened, writes: 0, notices, shows, layouts,
    arrive() { for (const show of waiting.splice(0)) show() },
    sync(change) { scene.saved = { ...scene.saved, ...change }; controller.sync(scene.saved) },
    maximize(id, isMaximized) {
      place(isMaximized)
      scene.sync({ focus: id, cards: scene.saved.cards.map(card => card.id === id ? { ...card, maximized: isMaximized } : card) })
    },
  }
  window.scene = scene
}

/** A menu with a field above its rows, as the zoom button opens. Values are applied as the field is left. */
window.openFieldMenu = () => {
  const applied: string[] = []
  const field = document.createElement('input')
  field.onblur = () => { applied.push(field.value) }
  menu({ x: 100, y: 100, header: field, items: ['看全部', '回到 100%'].map(label => ({ label, run: () => { applied.push(label) } })) })
  Object.assign(window, { applied })
}

/** Open a menu that offers one of three window commands, or a dialog over it, and note which commands run. */
window.openCovered = (cover) => {
  const ran: string[] = []
  const keys = new Shortcuts(true)
  for (const [id, code] of [['oa:offered', 'Digit0'], ['oa:disabled', 'Digit1'], ['oa:other', 'KeyD']] as const) {
    keys.register({ id, key: { code, shift: true }, editing: true, run: () => ran.push(id) })
  }
  keys.listen()
  menu({ x: 100, y: 100, header: document.createElement('input'), items: [
    { label: '提供的', command: 'oa:offered' }, { label: '不能用的', command: 'oa:disabled', disabled: true },
  ] })
  if (cover === 'dialog') void confirm({ title: '关闭？' })
  Object.assign(window, { ran })
}

/** A settings choice above a heading and a number field, neither of which belongs to its menu. */
window.openChoices = () => {
  const choice = document.createElement('button')
  choice.id = 'choice'
  choice.textContent = 'Monaco'
  choice.onclick = () => {
    menu({ button: choice, isChoice: true, items: ['Monaco', 'Menlo'].map(label => ({ label, checked: label === 'Monaco', run() {} })) })
  }
  choice.onkeydown = (event) => {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    choice.click()
  }
  const heading = document.createElement('h1')
  heading.textContent = '编辑器'
  const other = document.createElement('input')
  other.id = 'other'
  const form = document.createElement('div')
  form.style.cssText = 'position:fixed;inset:0;z-index:100;background:#222;padding:200px 40px'
  form.append(choice, heading, other)
  document.body.append(form)
}
