import type { AgentPermissionRequest, AgentPermissionResponse } from '@openatelier/contracts-backend'
import { button, element } from '../elements.ts'
import { markdown } from '../thread/markdown.ts'

type Action = NonNullable<AgentPermissionRequest['actions']>[number]

function describe(provider: string, action: Action) {
  if (action.id === 'reject' || action.id === 'dismiss') return { label: '拒绝' }
  if (action.id === 'implement') {
    const label = '按计划做'
    if (provider === 'codex') return { label, hint: '点了以后，照你现在选的权限做。' }
    if (provider === 'claude') return { label, hint: '点了以后，改、删、移动项目里的文件一般不再问你，别的照旧问。' }
    return { label }
  }
  if (provider === 'claude' && action.id === 'implement_resume') {
    const label = '按计划做，用原来的权限'
    if (action.label === 'Implement with Bypass') return { label, mode: '完全访问', hint: '一般什么都不再问你。' }
    if (action.label === 'Implement with Auto mode') return { label, mode: '自动模式', hint: '要不要问你，由模型判断。' }
  }
  return { label: action.label }
}

export function planActions(request: AgentPermissionRequest) {
  const actions: Action[] = request.actions?.length ? request.actions : [
    { id: 'reject', label: '拒绝', behavior: 'deny' },
    { id: 'accept', label: '按计划做', behavior: 'allow' },
  ]
  const primary = actions.find(action => action.variant === 'primary')
    ?? actions.find(action => !action.variant && action.behavior === 'allow')
  return actions.map((action) => {
    const response: AgentPermissionResponse = action.behavior === 'allow'
      ? { behavior: 'allow', selectedActionId: action.id }
      : { behavior: 'deny', selectedActionId: action.id, message: 'Denied by user' }
    return { ...describe(request.provider, action), primary: action === primary, response }
  })
}

export function planText(request: AgentPermissionRequest) {
  return [request.metadata?.planText, request.input?.plan].find((value): value is string => typeof value === 'string' && !!value.trim())
}

export function plan(request: AgentPermissionRequest, disabled: boolean, respond: (response: AgentPermissionResponse) => void) {
  const expand = button('放大看', 'plan-expand', () => resize(!header.classList.contains('plan-expanded')))
  const header = element('div', 'plan-header', element('div', 'strip', '等待审批'),
    element('div', 'plan-heading', element('strong', '', '按这份计划做吗？'), expand))
  const text = planText(request)
  const body = element('div', 'plan-text', typeof text === 'string' ? markdown(text) : element('pre', '', JSON.stringify(request.input ?? {})))
  body.tabIndex = 0
  const footer = element('div', 'plan-footer')
  const controls = element('div', 'answers')
  const actions = planActions(request)
  const resume = actions.find(action => action.mode)
  for (const { label, hint, mode, primary, response } of actions) {
    if (hint) {
      const prefix = mode ? '“' + label + '”（' + mode + '）' : '“' + label + '”'
      footer.append(element('p', 'plan-detail', resume ? prefix + '　' + hint : hint))
    }
    const control = button(label, primary ? 'allow' : 'plan-outline', () => respond(response))
    control.disabled = disabled
    controls.append(control)
  }
  if (resume) footer.append(element('p', 'plan-brief', '按计划做会自动改文件；用原来的权限是' + resume.mode + '，' + resume.hint))
  footer.append(element('p', '', '要改计划，直接在下面打字告诉它。'), controls)

  function resize(expanded: boolean) {
    header.classList.toggle('plan-expanded', expanded)
    const title = expanded ? '收起' : '放大看'
    expand.textContent = title
    expand.title = title
    expand.setAttribute('aria-label', title)
    expand.setAttribute('aria-expanded', String(expanded))
    expand.focus({ preventScroll: true })
  }
  return { header, body, footer }
}
