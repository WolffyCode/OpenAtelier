import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatViewModel } from '../../model/index.ts'
import { button, element } from '../elements.ts'
import { uploadFrom } from './attachments/index.ts'

/** Keep the picker inside the tab. The shell captures the original File objects before the change handler. */
export function filePicker(model: ChatViewModel, { plan, openPlan }: { plan: HTMLElement; openPlan(): void }, chat?: ChatTabCommands) {
  const upload = chat && uploadFrom(chat)
  const menu = element('div', 'file-menu')
  const trigger = button('附件', 'add', () => toggle(Boolean(menu.hidden)), 'plus')
  const root = element('div', 'file-picker', trigger, menu)
  trigger.disabled = !upload
  let disposed = false

  function toggle(open: boolean) {
    menu.hidden = !open
    if (open) openPlan()
    trigger.setAttribute('aria-expanded', String(open))
  }

  function drop(files: File[], role?: 'file' | 'image') {
    if (!upload || disposed || !files.length || model.getSnapshot().session.agent?.archivedAt) return
    void model.commands.composer.addFiles?.(files, upload, role)
  }

  for (const role of ['image', 'file'] as const) {
    const field = element('input', '')
    field.type = 'file'
    field.multiple = true
    if (role === 'image') field.accept = 'image/*'
    field.hidden = true
    field.onchange = () => {
      drop(Array.from(field.files ?? []), role)
      field.value = ''
    }
    root.append(field)
    const title = role === 'image' ? '从电脑选图片…' : '从电脑选文件…'
    menu.append(button(title, 'choice', () => {
      toggle(false)
      trigger.focus()
      field.click()
    }))
  }
  menu.append(plan)
  toggle(false)
  root.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) toggle(false)
  })
  root.onkeydown = (event) => {
    if (event.key !== 'Escape' || menu.hidden || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    toggle(false)
    trigger.focus()
  }
  return { root, drop, dispose() { disposed = true } }
}
