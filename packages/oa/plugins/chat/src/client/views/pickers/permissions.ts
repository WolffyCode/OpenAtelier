import type { ChatState, ChatViewModel } from '../../model/index.ts'
import { planMode } from '../../model/choices/controls.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'
import { menu } from './menu.ts'

function modeLabel(id: string, label: string, family: string) {
  switch (id) {
    case 'plan': return '计划模式'
    case 'default': return '每次都问'
    case 'acceptEdits': return '工作区内不问'
    case 'auto': return family === 'codex' ? '工作区内不问' : family === 'claude' ? '自动审查' : label
    case 'auto-review': return '自动审查'
    case 'full-access':
    case 'bypassPermissions': return '完全访问'
    default: return label
  }
}

export function permissions(model: ChatViewModel) {
  const popup = menu('权限模式', 'mode', 'permissions', () => {
    popup.panel.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
  })
  const { trigger } = popup
  const root = element('div', 'mode-picker', trigger, popup.panel)
  const plan = element('div', 'plan-choice')
  const actions = model.commands.choices
  const line = element('div', 'plan-line', icon('square-pen'), '计划模式')
  const toggle = button('计划模式', 'plan-toggle', () => {
    const current = planMode(model.getSnapshot())
    if (current !== undefined) void actions.setOption?.('plan_mode', !current)
  })
  toggle.setAttribute('role', 'switch')
  const reason = element('span', 'choice-reason')
  const detail = element('small', '')
  plan.append(line, detail)
  function openPlan() {
    if (plan.dataset.family !== 'claude') void actions.loadControls?.()
  }
  function update(state: ChatState, family: string) {
    const { choices, session, composer } = state
    const entry = choices.providers?.entries.find(item => item.provider === choices.selection?.provider)
    const modes = session.agent?.availableModes.length ? session.agent.availableModes : entry?.modes ?? []
    const selected = choices.selection?.modeId
    const current = modes.find(mode => mode.id === selected)
    const label = current ? modeLabel(current.id, current.label, family) : selected ?? ''
    const disabled = session.connection !== 'oa:ready' || !!session.agent?.archivedAt || (!session.target && composer.sending)
    trigger.disabled = !modes.length || disabled
    trigger.title = label || '权限模式'
    trigger.replaceChildren(icon('shield'), element('span', '', label), icon('chevron-down', 12))
    trigger.classList.toggle('danger', label === '完全访问')
    if (trigger.disabled) popup.close()
    popup.panel.replaceChildren()
    for (const mode of [...modes].sort((a, b) => Number(b.id === 'plan') - Number(a.id === 'plan'))) {
      const name = modeLabel(mode.id, mode.label, family)
      const row = button(name, 'choice', () => {
        popup.close(true)
        void actions.setMode?.(mode.id)
      })
      row.prepend(icon(mode.id === 'plan' ? 'square-pen' : 'shield'))
      if (mode.description) row.append(element('small', '', mode.description))
      row.classList.toggle('danger', name === '完全访问')
      row.setAttribute('aria-pressed', String(mode.id === selected))
      popup.panel.append(row)
    }
    plan.dataset.family = family
    const enabled = planMode(state)
    const failure = choices.controlError
    plan.hidden = family === 'claude' || (enabled === undefined && !failure && !choices.controlLoading)
    if (plan.hidden) return
    detail.hidden = !failure
    detail.textContent = failure?.message ?? ''
    if (enabled === undefined) {
      toggle.remove()
      reason.textContent = failure ? '没读出来' : '加载中…'
      if (!reason.parentNode) line.append(reason)
      return
    }
    reason.remove()
    if (!toggle.parentNode) line.append(toggle)
    toggle.setAttribute('aria-checked', String(enabled))
    toggle.disabled = disabled
    toggle.replaceChildren(enabled ? '开启' : '关闭', element('i', ''))
  }
  return { root, plan, openPlan, update, dispose: popup.close }
}
