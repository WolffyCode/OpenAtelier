import { chooser } from '../pickers/provider.ts'
import { canSend, canStop, type ChatModel, type ChatState } from '../../model/index.ts'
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
export function composer(model: ChatModel) {
  const input = element('textarea', 'input')
  input.rows = 1
  input.setAttribute('aria-label', '输入消息')
  let composing = false
  const resize = () => {
    input.style.height = 'auto'
    input.style.height = String(input.scrollHeight) + 'px'
  }
  input.oninput = () => {
    model.commands.composer.setText(input.value)
    resize()
  }
  input.addEventListener('compositionstart', () => { composing = true })
  input.addEventListener('compositionend', () => {
    composing = false
    model.commands.composer.setText(input.value)
  })
  input.onkeydown = (event) => {
    if (event.repeat && event.key === 'Enter' && !event.shiftKey && !composing && !event.isComposing) event.preventDefault()
    if (!submits(event, composing)) return
    event.preventDefault()
    if (canSend(model.getSnapshot())) void model.commands.composer.send()
  }
  const primary = button('发送', 'send', () => {
    const state = model.getSnapshot()
    if (canStop(state)) void model.commands.composer.stop()
    else if (canSend(state) && !composing) void model.commands.composer.send()
  })
  const expanded = button('展开输入框', 'add', () => {
    const open = surface.classList.toggle('expanded')
    expanded.setAttribute('aria-label', open ? '收起输入框' : '展开输入框')
    expanded.title = open ? '收起输入框' : '展开输入框'
    expanded.replaceChildren(icon(open ? 'restore-arrows' : 'max-arrows'))
    input.focus()
    resize()
  }, 'max-arrows')
  const picker = chooser(model)
  const mode = button('权限模式', 'mode', undefined, 'shield')
  const modeText = element('span', '')
  mode.append(modeText, icon('chevron-down', 12))
  const ring = element('span', 'ring')
  const toolbar = element('div', 'toolbar', button('附件', 'add', undefined, 'plus'), mode,
    element('span', 'space'), ring, picker.root, expanded, primary)
  const surface = element('div', 'surface', input, toolbar)
  const directory = element('div', 'location')
  const below = element('div', 'below')
  const hint = element('span', 'hint')
  const heading = welcome()
  const tray = element('div', 'tray', directory, surface)
  const root = element('footer', 'composer', tray, below)
  let previous: ChatState | undefined
  function update(state: ChatState) {
    const initial = !state.session.target
    const cwd = state.session.agent?.cwd ?? state.session.bootstrap?.workspace?.cwd ?? ''
    const folder = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd
    heading.hidden = !initial
    directory.hidden = !initial
    below.hidden = initial
    ring.hidden = initial
    if (!previous || previous.session !== state.session) {
      directory.replaceChildren(icon('folder'), folder, icon('chevron-down', 12))
      below.replaceChildren(element('span', 'fixed', icon('folder', 13), folder), hint)
      below.title = directory.title = cwd
      root.classList.toggle('draft', initial)
    }
    if (!previous || previous.session.agent !== state.session.agent || previous.session.bootstrap !== state.session.bootstrap ||
        previous.choices !== state.choices || previous.session.connection !== state.session.connection ||
        previous.session.target !== state.session.target || previous.composer.sending !== state.composer.sending) {
      picker.update(state)
      const id = state.session.agent?.currentModeId
      modeText.textContent = state.session.agent?.availableModes.find(m => m.id === id)?.label ?? id ?? ''
    }
    input.placeholder = initial ? '说说要做什么' : '接着聊'
    if (!composing && input.value !== state.composer.text) {
      const { selectionStart, selectionEnd, selectionDirection } = input
      input.value = state.composer.text
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
    }
    const busy = state.timeline.running || state.composer.stopping || state.requests.pending.length > 0
    const action = busy ? '停止' : '发送'
    if (primary.dataset.action !== action) {
      primary.dataset.action = action
      primary.setAttribute('aria-label', action)
      primary.title = action
      primary.replaceChildren(busy ? icon('square', 11) : icon('arrow-up'))
    }
    primary.disabled = busy ? !canStop(state) : !canSend(state)
    hint.textContent = busy ? '停止' : ''
    if (previous?.composer.text !== state.composer.text || previous.session.target !== state.session.target) resize()
    previous = state
  }
  return { root, input, heading, update, resize }
}
