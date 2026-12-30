import { filePicker } from './files.ts'
import { attachmentStrip } from './attachments/index.ts'
import { queueBar } from './queue/index.ts'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import { chooser } from '../pickers/provider.ts'
import { canSend, canStop, type ChatViewModel, type ChatState } from '../../model/index.ts'
import { isBlank, working } from '../../model/composer/index.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'

/** Match the embedded greeting's local time bands. */
function greeting() {
  const hour = new Date().getHours()
  if (hour < 5 || hour >= 23) return '夜深了，忙完早点休息'
  if (hour < 11) return '早上好，今天做点什么？'
  if (hour < 14) return '中午好，要做点什么？'
  if (hour < 18) return '下午好，接着做点什么？'
  return '晚上好，要做点什么？'
}

function welcome() {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 290 210')
  svg.setAttribute('aria-hidden', 'true')
  for (const [x, y] of [[38, 22], [124, 84]] as const) {
    const rect = document.createElementNS(ns, 'rect')
    for (const [key, value] of Object.entries({ x, y, width: 128, height: 92, rx: 22 })) rect.setAttribute(key, String(value))
    svg.append(rect)
  }
  return element('h1', 'hello', svg, element('span', '', greeting()))
}

export function submits(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode' | 'repeat'>, composing: boolean) {
  return event.key === 'Enter' && !event.shiftKey && !event.repeat && !event.isComposing && !composing && event.keyCode !== 229
}

/** Keep the actual editor mounted across first delivery, streaming, and lost connections. */
export function composer(model: ChatViewModel, chat?: ChatTabCommands, onSend?: () => void) {
  const picker = chooser(model, chat)
  const files = filePicker(model, picker, chat)
  const attachments = attachmentStrip(model, chat)
  const queue = queueBar(model, chat, onSend)
  const commands = model.commands.composer
  function submit(queue: boolean) {
    if (composing || !canSend(model.getSnapshot())) return
    model.commands.choices.dismissSettingNotice?.()
    void commands.send(queue ? 'queue' : 'steer')
    onSend?.()
  }
  function edit() {
    commands.setText(input.value)
    // This redraws at once, and the input would go back to a draft that does not have the new text yet.
    model.commands.choices.dismissSettingNotice?.()
  }
  const input = element('textarea', 'input')
  input.rows = 1
  input.setAttribute('aria-label', '输入消息')
  let composing = false
  const resize = () => {
    input.style.height = 'auto'
    input.style.height = String(input.scrollHeight) + 'px'
  }
  function show(text: string) {
    if (composing || input.value === text) return
    const { selectionStart, selectionEnd, selectionDirection } = input
    input.value = text
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
    resize()
  }
  input.onpaste = (event) => {
    const items = event.clipboardData?.files
    if (!items?.length || !chat) return
    event.preventDefault()
    files.drop(Array.from(items))
  }
  input.oninput = () => {
    // Unfinished pinyin is not a draft yet. Another window would show it.
    if (!composing) edit()
    resize()
  }
  input.addEventListener('compositionstart', () => { composing = true })
  input.addEventListener('compositionend', ({ data }) => {
    composing = false
    // Dropping the candidates writes nothing. Chromium does not bring back the selection they replaced, and another
    // window may have changed the draft since. The draft shows both.
    if (data) edit()
    else show(model.getSnapshot().composer.text)
  })
  input.onkeydown = (event) => {
    if (event.defaultPrevented || composing || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      if (event.repeat) return
      const collapse = surface.classList.contains('expanded')
      if (!collapse && !canStop(model.getSnapshot())) return
      event.preventDefault()
      event.stopPropagation()
      if (collapse) expanded.click()
      else void model.commands.composer.stop()
      return
    }
    if (event.repeat && event.key === 'Enter' && !event.shiftKey) event.preventDefault()
    if (!submits(event, composing)) return
    event.preventDefault()
    const state = model.getSnapshot()
    submit(event.ctrlKey && (working(state) || state.requests.pending.length > 0))
  }
  const primary = button('发送', 'send', () => {
    const state = model.getSnapshot()
    if (canStop(state)) void model.commands.composer.stop()
    else submit(false)
  })
  const expanded = button('展开输入框', 'add', () => {
    const open = surface.classList.toggle('expanded')
    expanded.setAttribute('aria-label', open ? '收起输入框' : '展开输入框')
    expanded.title = open ? '收起输入框' : '展开输入框'
    expanded.replaceChildren(icon(open ? 'restore-arrows' : 'max-arrows'))
    input.focus()
    resize()
  }, 'max-arrows')
  const ring = element('span', 'ring')
  const toolbar = element('div', 'toolbar', files.root, picker.mode,
    element('span', 'space'), ring, picker.root, expanded, primary)
  const surface = element('div', 'surface', attachments.root, input, toolbar)
  const below = element('div', 'below')
  const hint = element('span', 'hint')
  const heading = welcome()
  const tray = element('div', 'tray', picker.directory, surface)
  const restore = button('恢复', '', () => { void model.commands.session.restore() })
  const archived = element('div', 'notice', element('span', '', '对话已归档'), restore)
  const editor = element('div', 'editor', queue.root, tray, below)
  const root = element('footer', 'composer', editor)
  let previous: ChatState | undefined
  function update(state: ChatState) {
    const initial = isBlank(state)
    const source = state.choices.source
    const selected = source?.kind === 'managed_directory' ? '只聊天 · 不放项目' : source?.path
    const cwd = state.session.agent?.cwd ?? selected ?? state.session.bootstrap?.workspace?.cwd ?? ''
    const folder = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd
    heading.hidden = !initial
    root.classList.toggle('draft', initial)
    const inactive = !!state.session.restoring || !!state.session.agent?.archivedAt
    const content = inactive ? archived : editor
    if (root.firstChild !== content) root.replaceChildren(content)
    restore.disabled = !!state.session.restoring || state.session.connection !== 'oa:ready'
    below.hidden = initial || inactive
    attachments.update(state)
    queue.update(state)
    ring.hidden = initial
    if (!previous || below.title !== cwd) {
      below.replaceChildren(element('span', 'fixed', icon('folder', 13), folder), hint)
      below.title = cwd
    }
    if (!previous || previous.session.agent !== state.session.agent || previous.session.bootstrap !== state.session.bootstrap ||
        previous.choices !== state.choices || previous.session.connection !== state.session.connection ||
        previous.session.target !== state.session.target || previous.composer.sending !== state.composer.sending ||
        isBlank(previous) !== initial) {
      picker.update(state)
    }
    input.placeholder = initial ? '说说要做什么' : '接着聊'
    show(state.composer.text)
    const busy = working(state) || state.composer.stopping
    const action = busy ? '停止' : '发送'
    if (primary.dataset.action !== action) {
      primary.dataset.action = action
      primary.setAttribute('aria-label', action)
      primary.title = action
      primary.replaceChildren(busy ? icon('square', 11) : icon('arrow-up'))
    }
    primary.disabled = busy ? !canStop(state) : !canSend(state)
    hint.textContent = busy ? '停止' : ''
    if (!previous || previous.composer.text !== state.composer.text || isBlank(previous) !== initial) resize()
    previous = state
  }
  function dispose() {
    picker.dispose()
    files.dispose()
    attachments.dispose()
    queue.dispose()
  }
  return { root, input, heading, update, resize, drop: files.drop, dispose }
}
