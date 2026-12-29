import { element, icon, position } from './dom.ts'

export type MenuItem = {
  label: string
  icon?: string
  run?: () => void
  disabled?: boolean
  checked?: boolean
  shortcut?: string
  heading?: boolean
  tip?: string
  note?: string
  danger?: boolean
  children?: (MenuItem | null)[]
}

/** Wrap vertical selection, skipping disabled commands and separators. */
export function nextIndex(available: boolean[], previous: number, direction: 1 | -1) {
  for (let n = 1; n <= available.length; n++) {
    const index = (previous + n * direction + available.length) % available.length
    if (available[index]) return index
  }
  return -1
}

/** Fit a choice menu on one side of its trigger without covering it. */
export function menuPlacement(anchor: Pick<DOMRect, 'top' | 'bottom'>, height: number, viewport: number) {
  const gap = 4
  const margin = 8
  const below = viewport - anchor.bottom - gap - margin
  const above = anchor.top - gap - margin
  const up = height > below && above > below
  const maxHeight = Math.max(0, up ? above : below)
  return { y: up ? anchor.top - gap - Math.min(height, maxHeight) : anchor.bottom + gap, maxHeight }
}

/** A single popup tree owns dismissal, nested selection and keyboard focus. */
export function menu(options: ({ x: number; y: number } | { trigger: HTMLElement }) & {
  items: (MenuItem | null)[]
  minWidth?: number
  header?: HTMLElement
  onClose?(): void
}) {
  const trigger = 'trigger' in options ? options.trigger : undefined
  const prior = trigger ?? document.activeElement
  const lifetime = new AbortController()
  const { signal } = lifetime
  document.dispatchEvent(new Event('oa:menu.dismiss'))
  const stack: HTMLElement[] = []
  function pop(depth: number) {
    while (stack.length > depth) stack.pop()?.remove()
  }
  function close() {
    if (signal.aborted) return
    const restore = stack.some(node => node.contains(document.activeElement))
    lifetime.abort()
    pop(0)
    if (restore && prior instanceof HTMLElement) prior.focus({ preventScroll: true })
    options.onClose?.()
  }
  function draw(items: (MenuItem | null)[], x: number, y: number, anchor?: HTMLElement) {
    const depth = stack.length
    const box = element('div', 'oa-menu')
    box.setAttribute('role', 'menu')
    box.dataset.oaModal = ''
    box.tabIndex = -1
    if (!depth && trigger) box.classList.add('oa-choice-menu')
    if (!depth && options.minWidth) box.style.setProperty('--oa-menu-width', options.minWidth + 'px')
    if (!depth && options.header) box.append(options.header)
    stack.push(box)
    const rows: HTMLButtonElement[] = []
    const available: boolean[] = []
    const submenus: (() => void)[] = []
    for (const item of items) {
      if (!item) {
        box.append(element('hr'))
        continue
      }
      if (item.heading) {
        const heading = element('div', 'oa-menu-heading', item.label)
        if (item.icon) heading.prepend(icon(item.icon, 12))
        if (item.tip) heading.title = item.tip
        box.append(heading)
        continue
      }
      const image = item.checked ? 'actions/checked' : item.icon
      const row = element('button', item.danger ? 'danger' : '', image ? icon(image) : element('i'), element('span', '', item.label))
      if (item.tip) row.title = item.tip
      if (item.note) row.append(element('small', '', item.note))
      else if (item.shortcut && !item.disabled) row.append(element('small', 'oa-menu-key', item.shortcut))
      if (item.children) {
        row.setAttribute('aria-haspopup', 'menu')
        row.append(icon('general/chevronRight'))
      }
      if (item.checked !== undefined) row.setAttribute('aria-checked', String(item.checked))
      row.setAttribute('role', item.checked === undefined ? 'menuitem' : trigger ? 'menuitemradio' : 'menuitemcheckbox')
      row.disabled = !!item.disabled
      row.tabIndex = -1
      const branch = () => {
        if (item.disabled) return
        pop(depth + 1)
        if (!item.children) return
        const rect = row.getBoundingClientRect()
        draw(item.children, rect.right, rect.top - 4, row)
      }
      // Scrolling a choice list under a still pointer must not move keyboard focus.
      if (trigger) row.onpointermove = () => row.focus({ preventScroll: true })
      else row.onpointerenter = () => {
        row.focus({ preventScroll: true })
        branch()
      }
      row.onclick = () => {
        if (item.children) return branch()
        close()
        item.run?.()
      }
      box.append(row)
      rows.push(row)
      available.push(!row.disabled)
      submenus.push(branch)
    }
    box.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return
      const row = rows.findIndex(button => button === document.activeElement)
      switch (event.key) {
        case 'Home': rows[nextIndex(available, -1, 1)]?.focus(); break
        case 'End': rows[nextIndex(available, 0, -1)]?.focus(); break
        case 'ArrowDown': rows[nextIndex(available, row, 1)]?.focus(); break
        case 'ArrowUp': rows[nextIndex(available, Math.max(row, 0), -1)]?.focus(); break
        case 'ArrowRight': submenus[row]?.(); break
        case 'ArrowLeft':
        case 'Escape':
          if (!anchor) close()
          else { pop(depth); anchor.focus() }
          break
        case 'Tab': close(); return
        default: return
      }
      event.preventDefault()
      event.stopPropagation()
    }
    document.body.append(box)
    if (anchor && x + box.offsetWidth > window.innerWidth - 8) x = anchor.getBoundingClientRect().left - box.offsetWidth
    if (trigger && !depth) {
      const rect = trigger.getBoundingClientRect()
      box.style.width = rect.width + 'px'
      box.style.minWidth = '0'
      const place = menuPlacement(rect, box.scrollHeight, window.innerHeight)
      box.style.maxHeight = place.maxHeight + 'px'
      y = place.y
    }
    position(box, x, y)
    const checked = trigger && rows.find(row => !row.disabled && row.getAttribute('aria-checked') === 'true')
    const initial = checked ?? rows[nextIndex(available, -1, 1)] ?? box
    initial.focus({ preventScroll: true })
    if (checked) checked.scrollIntoView({ block: 'nearest' })
  }
  document.addEventListener('oa:menu.dismiss', close, { signal })
  document.addEventListener('pointerdown', (event) => {
    if (trigger && event.composedPath().includes(trigger)) return
    if (stack.some(node => event.composedPath().includes(node))) return
    if (trigger && !event.composedPath().some(node => node instanceof HTMLElement &&
      (node.tabIndex >= 0 || node.isContentEditable || node instanceof HTMLLabelElement))) {
      // A pointer's default focus action runs after dismissal and would move focus from the trigger to the body.
      event.preventDefault()
    }
    close()
  }, { signal, capture: true })
  window.addEventListener('resize', close, { signal })
  window.addEventListener('blur', close, { signal })
  if ('trigger' in options) {
    const anchor = options.trigger
    window.addEventListener('scroll', (event) => {
      if (!stack.some(node => event.composedPath().includes(node))) close()
    }, { capture: true, signal })
    draw(options.items, anchor.getBoundingClientRect().left, 0)
  } else draw(options.items, options.x, options.y)
  return close
}

/** A reversible operation may supply one undo action. */
export function toast(message: string, action?: { label: string; run(): void }, ms = 4000) {
  const stack = document.querySelector('.oa-toasts') ?? element('section', 'oa-toasts')
  if (!stack.isConnected) document.body.append(stack)
  const box = element('div', 'oa-toast', message)
  box.setAttribute('role', 'status')
  const dismiss = () => {
    clearTimeout(timer)
    box.remove()
    if (!stack.childElementCount) stack.remove()
  }
  const timer = setTimeout(dismiss, ms)
  if (action) {
    const button = element('button', '', action.label)
    button.onclick = () => { dismiss(); action.run() }
    box.append(button)
  }
  const close = element('button', '', icon('general/close', 14))
  close.setAttribute('aria-label', '关闭')
  close.onclick = dismiss
  box.append(close)
  stack.append(box)
  return dismiss
}

/** Escape, backdrop or page teardown always decline a destructive action. */
export function confirm(options: { title: string; body?: string; accept?: string; danger?: boolean }): Promise<boolean> {
  const cancel = element('button', '', '取消')
  const accept = element('button', options.danger ? 'danger' : 'accent', options.accept ?? '确定')
  const dialog = element('dialog', 'oa-dialog', element('strong', '', options.title),
    element('p', '', options.body ?? ''), element('footer', '', cancel, accept))
  dialog.setAttribute('aria-label', options.title)
  return new Promise((resolve) => {
    const reject = () => dialog.close()
    cancel.onclick = reject
    accept.onclick = () => dialog.close('accept')
    dialog.onclick = (event) => { if (event.target === dialog) reject() }
    dialog.onclose = () => {
      document.removeEventListener('oa:dialog.dismiss', reject)
      dialog.remove()
      resolve(dialog.returnValue === 'accept')
    }
    document.addEventListener('oa:dialog.dismiss', reject)
    document.body.append(dialog)
    dialog.showModal()
  })
}
