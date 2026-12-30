import { element, icon, position, positionBy, positionChoices } from './dom.ts'

export type MenuItem = {
  label: string
  icon?: string
  run?: () => void
  disabled?: boolean
  checked?: boolean
  shortcut?: string
  /** The window command this item stands for. Its keys keep working while the menu is open. */
  command?: `oa:${string}`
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

/**
 * A single popup tree owns dismissal, nested selection and keyboard focus.
 * @param options.button - opens the menu beside this button instead of at a point. Pressing it again is left to its owner.
 * @param options.isChoice - the items are the values of the button: the menu is as wide and starts at the checked one.
 */
export function menu(options: ({ x: number; y: number } | { button: HTMLElement; isChoice?: boolean }) & {
  items: (MenuItem | null)[]
  minWidth?: number
  header?: HTMLElement
  onClose?(): void
}) {
  const button = 'button' in options ? options.button : undefined
  const isChoice = 'isChoice' in options && !!options.isChoice
  const checkedRole = isChoice ? 'menuitemradio' : 'menuitemcheckbox'
  const prior = button ?? document.activeElement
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
  function draw(items: (MenuItem | null)[], place: (box: HTMLElement) => void, anchor?: HTMLElement) {
    const depth = stack.length
    const box = element('div', 'oa-menu')
    box.setAttribute('role', 'menu')
    box.dataset.oaModal = ''
    box.tabIndex = -1
    if (isChoice) box.classList.add('oa-choice-menu')
    if (!depth && options.minWidth) box.style.setProperty('--oa-menu-width', options.minWidth + 'px')
    if (!depth && options.header) box.append(options.header)
    const commands = items.flatMap(item => item?.command && !item.disabled ? [item.command] : [])
    if (commands.length) box.dataset.oaCommands = commands.join(' ')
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
      row.setAttribute('role', item.checked === undefined ? 'menuitem' : checkedRole)
      row.disabled = !!item.disabled
      row.tabIndex = -1
      const branch = () => {
        if (item.disabled) return
        pop(depth + 1)
        if (!item.children) return
        const rect = row.getBoundingClientRect()
        draw(item.children, (box) => {
          const hasRoom = rect.right + box.offsetWidth <= window.innerWidth - 8
          position(box, hasRoom ? rect.right : rect.left - box.offsetWidth, rect.top - 4)
        }, row)
      }
      const point = () => {
        // A value being typed in the header keeps the focus.
        if (options.header?.contains(document.activeElement)) return
        row.focus({ preventScroll: true })
        if (!isChoice) branch()
      }
      // Choices that scroll under a still pointer must not take the focus.
      if (isChoice) row.onpointermove = point
      else row.onpointerenter = point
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
      if (event.metaKey || event.ctrlKey || event.altKey) return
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
    place(box)
    const checked = isChoice ? rows.find((row, index) => available[index] && row.getAttribute('aria-checked') === 'true') : undefined
    ;(checked ?? rows[nextIndex(available, -1, 1)] ?? box).focus({ preventScroll: true })
    checked?.scrollIntoView({ block: 'nearest' })
  }
  document.addEventListener('oa:menu.dismiss', close, { signal })
  document.addEventListener('pointerdown', (event) => {
    const inside = button ? [...stack, button] : stack
    const path = event.composedPath()
    if (inside.some(node => path.includes(node))) return
    const takesFocus = path.some(node => node instanceof HTMLElement &&
      (node.tabIndex >= 0 || node.isContentEditable || node instanceof HTMLLabelElement))
    // The browser moves the focus after this handler. On an empty spot it would leave the button for the page.
    if (isChoice && !takesFocus) event.preventDefault()
    close()
  }, { signal, capture: true })
  window.addEventListener('resize', close, { signal })
  window.addEventListener('blur', close, { signal })
  if (isChoice) {
    window.addEventListener('scroll', (event) => {
      if (!stack.some(node => event.composedPath().includes(node))) close()
    }, { signal, capture: true })
  }
  draw(options.items, (box) => {
    if (!('button' in options)) position(box, options.x, options.y)
    else if (isChoice) positionChoices(box, options.button)
    else positionBy(box, options.button)
  })
  return close
}

/** A reversible operation may supply one undo action. Zero keeps the notice until dismissed. */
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
  const timer = ms ? setTimeout(dismiss, ms) : undefined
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
