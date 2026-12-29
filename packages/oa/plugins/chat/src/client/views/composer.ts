import type { ProviderSummary } from '@openatelier/contracts-backend'
import type { ChatModel, ChatState } from '../model/index.ts'
import { button, element } from './elements.ts'
import { icon } from './icons.ts'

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

type Identity = Pick<ChatState, 'bootstrap' | 'provider'> & {
  agent: Pick<NonNullable<ChatState['agent']>, 'provider' | 'model'> | null
}

/** Never infer an adapter from a catalog key or display the model of a different agent. */
export function providerDisplay({ bootstrap, provider, agent }: Identity) {
  const entry = bootstrap?.providers.find(option => option.id === provider)
  if (!entry || (agent && agent.provider !== entry.id)) return
  const model = agent?.model ?? entry.model
  return { id: entry.id, family: entry.family, model }
}

export function providerName({ id, family }: Pick<ProviderSummary, 'id' | 'family'>) {
  return id === family ? id : id + ' (' + family + ')'
}

function chooser(model: ChatModel) {
  const menu = element('div', 'picker')
  const trigger = button('选择提供方', 'segment', () => toggle(Boolean(menu.hidden)))
  menu.hidden = true
  function toggle(open: boolean) {
    menu.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
  }
  function update(state: ChatState) {
    const options = state.bootstrap?.providers ?? []
    const selected = providerDisplay(state)
    const strength = state.agent?.effectiveThinkingOptionId ?? state.agent?.thinkingOptionId
    trigger.disabled = !!state.target || state.sending || state.connection !== 'oa:ready' || !options.some(p => p.available)
    if (trigger.disabled) toggle(false)
    trigger.title = selected ? [providerName(selected), selected.model, strength].filter(Boolean).join(' · ') : '选择提供方'
    trigger.setAttribute('aria-label', '提供方与模型 ' + trigger.title)
    trigger.replaceChildren()
    if (selected) {
      trigger.append(icon(selected.family, 14), element('b', '', selected.model ?? selected.id))
      if (strength) trigger.append(element('span', 'strength', strength))
    } else trigger.append(element('b', '', '选择提供方'))
    trigger.append(icon('chevron-down', 12))
    menu.replaceChildren()
    for (const option of options) {
      if (!option.available) continue
      const name = providerName(option)
      const row = button(name, 'choice', () => {
        toggle(false)
        model.setProvider(option.id)
        trigger.focus()
      })
      row.prepend(icon(option.family, 16))
      if (option.model) {
        row.append(element('span', '', option.model))
        row.title = name + ' · ' + option.model
        row.setAttribute('aria-label', row.title)
      }
      row.setAttribute('aria-pressed', String(option.id === selected?.id))
      if (option.id === selected?.id) row.append(icon('check', 14))
      menu.append(row)
    }
  }
  const root = element('div', 'options', trigger, menu)
  root.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) toggle(false)
  })
  root.onkeydown = (event) => {
    if (event.key === 'Escape') {
      toggle(false)
      trigger.focus()
    }
  }
  return { root, update }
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
    model.setDraft(input.value)
    resize()
  }
  input.addEventListener('compositionstart', () => { composing = true })
  input.addEventListener('compositionend', () => {
    composing = false
    model.setDraft(input.value)
  })
  input.onkeydown = (event) => {
    if (event.repeat && event.key === 'Enter' && !event.shiftKey && !composing && !event.isComposing) event.preventDefault()
    if (!submits(event, composing)) return
    event.preventDefault()
    if (model.getSnapshot().canSend) void model.send()
  }
  const primary = button('发送', 'send', () => {
    const state = model.getSnapshot()
    if (state.canStop) void model.stop()
    else if (state.canSend && !composing) void model.send()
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
    const initial = !state.target
    const cwd = state.bootstrap?.workspace?.cwd ?? ''
    const folder = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd
    heading.hidden = !initial
    directory.hidden = !initial
    below.hidden = initial
    ring.hidden = initial
    if (!previous || previous.bootstrap !== state.bootstrap || previous.target !== state.target) {
      directory.replaceChildren(icon('folder'), folder, icon('chevron-down', 12))
      below.replaceChildren(element('span', 'fixed', icon('folder', 13), folder), hint)
      below.title = directory.title = cwd
      root.classList.toggle('draft', initial)
    }
    if (!previous || previous.agent !== state.agent || previous.bootstrap !== state.bootstrap ||
        previous.provider !== state.provider || previous.connection !== state.connection ||
        previous.target !== state.target || previous.sending !== state.sending) {
      picker.update(state)
      const id = state.agent?.currentModeId
      modeText.textContent = state.agent?.availableModes.find(m => m.id === id)?.label ?? id ?? ''
    }
    input.placeholder = initial ? '说说要做什么' : '接着聊'
    if (!composing && input.value !== state.draft) {
      const { selectionStart, selectionEnd, selectionDirection } = input
      input.value = state.draft
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
    }
    const busy = state.running || state.stopping || state.permissions.length > 0
    const action = busy ? '停止' : '发送'
    if (primary.dataset.action !== action) {
      primary.dataset.action = action
      primary.setAttribute('aria-label', action)
      primary.title = action
      primary.replaceChildren(busy ? icon('square', 11) : icon('arrow-up'))
    }
    primary.disabled = busy ? !state.canStop : !state.canSend
    hint.textContent = busy ? '停止' : ''
    if (previous?.draft !== state.draft || previous.target !== state.target) resize()
    previous = state
  }
  return { root, input, heading, update, resize }
}
