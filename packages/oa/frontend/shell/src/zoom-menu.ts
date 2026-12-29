import type { CanvasController, CanvasRecord } from '@openatelier/frontend-canvas'
import { element as el, menu } from '@openatelier/frontend-ui-base'
import { button } from './panel.ts'

const PERCENT = { least: 10, most: 200 }

/** The zoom a canvas is drawn at. Only an infinite canvas has one of its own. */
export function shownPercent({ mode, camera }: CanvasRecord) {
  return mode === 'free' ? Math.round(camera.zoom * 100) : 100
}

/** @returns The percentage typed, moved to the nearest one allowed; undefined if it is not a number. */
export function typedPercent(text: string) {
  const digits = text.trim().replace(/[%％]$/u, '')
  const percent = Number(digits)
  if (!digits || !Number.isFinite(percent)) return
  return Math.min(PERCENT.most, Math.max(PERCENT.least, percent))
}

/** A field with the zoom, which can be typed over. Enter and leaving the field apply it, Escape drops it. */
function percentField(canvas: Pick<CanvasController, 'zoomTo'>, get: () => CanvasRecord) {
  const field = el('input', 'oa-zoom-value')
  field.inputMode = 'numeric'
  field.setAttribute('aria-label', '缩放比例')
  let isEdited = false
  let shown = shownPercent(get())
  function show() {
    const percent = shownPercent(get())
    // Zoomed by the wheel since, the canvas must not go to what was typed before.
    if (percent !== shown) isEdited = false
    shown = percent
    const text = percent + '%'
    if (isEdited || field.value === text) return
    field.value = text
    // The next digits typed replace the number, as they do when the field is entered.
    if (document.activeElement === field) field.select()
  }
  function apply() {
    if (!isEdited) return
    isEdited = false
    const percent = typedPercent(field.value)
    if (percent === undefined) return show()
    field.value = percent + '%'
    canvas.zoomTo(percent / 100)
  }
  field.oninput = () => { isEdited = true }
  field.onblur = apply
  field.onpointerdown = (event) => {
    if (document.activeElement === field) return
    // The default action would put the caret where it was pressed and drop the selection.
    event.preventDefault()
    field.focus()
    field.select()
  }
  field.onkeydown = (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') return
    if (event.key === 'Escape' && !isEdited) return
    // The menu moves its selection with the same keys.
    event.stopPropagation()
    if (event.key === 'Enter') apply()
    if (event.key === 'Escape') {
      isEdited = false
      show()
    }
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      field.select()
    }
  }
  /** Another command changes the zoom. Its flight ends later, and leaving the field meanwhile must not apply what was typed. */
  function drop() {
    isEdited = false
    show()
  }
  show()
  return { field, show, apply, drop }
}

type ZoomHost = {
  canvas: Pick<CanvasController, 'command' | 'zoomTo'>
  /** The canvas as it is now. */
  get(): CanvasRecord
  /** The keys of a command, as the search shows them. */
  hint(id: `oa:${string}`): string | undefined
  closed(): void
}

/**
 * The menu of the zoom button.
 * @returns `show` a zoom that changed while the menu is open, and `drop` a number typed but not applied.
 */
export function zoomMenu(opener: HTMLElement, { canvas, get, hint, closed }: ZoomHost) {
  const { mode, focus } = get()
  const isLocked = mode !== 'free'
  const reason = isLocked ? '只有无限画布能缩放' : undefined
  const noFocus = focus ? undefined : '没有焦点卡'
  const cannotFocus = mode === 'fixed' ? '卡都在这一屏上' : noFocus
  const decrease = button('缩小', () => canvas.command('zoomOut'), 'oi/general/zoomOut', 'oa-zoom-step')
  const increase = button('放大', () => canvas.command('zoomIn'), 'oi/general/zoomIn', 'oa-zoom-step')
  const { field, show, apply, drop } = percentField(canvas, get)
  const header = el('div', 'oa-zoom-bar', decrease, field, increase)
  header.setAttribute('aria-disabled', String(isLocked))
  decrease.disabled = increase.disabled = field.disabled = isLocked
  const keysOf = (command: `oa:${string}`) => ({ command, shortcut: hint(command) })
  opener.setAttribute('aria-expanded', 'true')
  menu({ button: opener, minWidth: 248, header, onClose: () => {
    opener.setAttribute('aria-expanded', 'false')
    apply()
    closed()
  }, items: [
    { label: '看全部', ...keysOf('oa:canvas.fit'), disabled: isLocked, note: reason, icon: 'image/fitContent',
      run: () => canvas.command('fitAll') },
    { label: '对准焦点卡', ...keysOf('oa:canvas.focus'), disabled: !!cannotFocus, note: cannotFocus, icon: 'general/locate',
      run: () => canvas.command('revealFocused') },
    { label: '回到 100%', ...keysOf('oa:canvas.actual'), disabled: isLocked, note: reason, icon: 'general/refresh',
      run: () => canvas.command('actualSize') },
  ] })
  return { show, drop }
}
