import { element, icon, menuPlacement, position } from './dom.ts'
import { menu } from './popups.ts'

export type ChoiceRow = { label: string; group: string; value: string; icon: string }
export interface ChoiceList {
  title: string
  placeholder: string
  subscribe(update: (rows: ChoiceRow[]) => void): () => void
}

/** Keep the search and current choice local while the options change underneath the popup. */
export function choiceButton(button: HTMLButtonElement, choices: ChoiceList, run: (value: string) => void) {
  button.title = choices.title
  button.setAttribute('aria-label', choices.title)
  button.setAttribute('aria-haspopup', 'menu')
  button.setAttribute('aria-expanded', 'false')
  button.hidden = true
  let rows: ChoiceRow[] = []
  let unsubscribe: (() => void) | undefined
  let close: (() => void) | undefined
  const input = element('input')
  input.placeholder = choices.placeholder
  input.setAttribute('aria-label', choices.placeholder)
  const list = element('div', 'oa-picker-list')
  const panel = element('div', 'oa-picker', element('div', 'oa-picker-title', choices.title), input, list)

  function place() {
    const box = panel.parentElement
    if (!box) return
    const rect = button.getBoundingClientRect()
    const { y, maxHeight } = menuPlacement(rect, box.scrollHeight, window.innerHeight)
    box.style.maxHeight = maxHeight + 'px'
    const left = rect.left + box.offsetWidth > window.innerWidth - 8 ? rect.right - box.offsetWidth : rect.left
    position(box, left, y)
  }
  function render() {
    const selected = document.activeElement === input ? undefined : list.querySelector<HTMLButtonElement>(':focus')?.value
    const query = input.value.trim().toLocaleLowerCase()
    list.replaceChildren()
    let group: string | undefined
    let restore: HTMLButtonElement | undefined
    for (const row of rows) {
      if (!(row.group + '/' + row.label + ' ' + row.value).toLocaleLowerCase().includes(query)) continue
      if (row.group && row.group !== group) {
        const heading = element('div', 'oa-picker-heading', row.group)
        heading.title = row.group
        list.append(heading)
      }
      group = row.group
      const item = element('button', '', icon(row.icon, 15), element('span', '', row.label))
      item.type = 'button'
      item.setAttribute('role', 'menuitem')
      item.value = row.value
      item.title = row.value
      item.onclick = () => { close?.(); run(row.value) }
      list.append(item)
      if (selected === row.value) restore = item
    }
    if (selected !== undefined) (restore ?? input).focus({ preventScroll: true })
    if (close) place()
  }
  input.oninput = render
  panel.onkeydown = (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape' || event.key === 'Tab') return
    event.stopPropagation()
    const items = [...list.querySelectorAll('button')]
    if (event.key === 'Enter' && event.target === input) {
      event.preventDefault()
      items[0]?.click()
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const controls = [input, ...items]
    const i = controls.findIndex(item => item === event.target)
    controls[(i + (event.key === 'ArrowUp' ? -1 : 1) + controls.length) % controls.length]?.focus()
  }
  button.onclick = () => {
    if (close) return close()
    input.value = ''
    render()
    button.setAttribute('aria-expanded', 'true')
    close = menu({ button, items: [], header: panel, onClose() {
      close = undefined
      button.setAttribute('aria-expanded', 'false')
    } })
    place()
    input.focus({ preventScroll: true })
  }
  return {
    show() {
      unsubscribe ??= choices.subscribe((next) => {
        rows = next
        button.hidden = !rows.length
        if (!rows.length) close?.()
        else if (close) render()
      })
    },
    hide() {
      close?.()
      unsubscribe?.()
      unsubscribe = undefined
      button.hidden = true
      rows = []
    },
  }
}
