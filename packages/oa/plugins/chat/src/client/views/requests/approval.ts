import type { AgentPermissionRequest, AgentPermissionResponse } from '@openatelier/contracts-backend'
import { button, element } from '../elements.ts'
import { diffView } from '../thread/diff.ts'
import { plan } from './plan.ts'

/** Expose direction overrides and invisible formatting in a command before a decision. */
export function visibleCommand(command: string) {
  return command.replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]/gu, character =>
    '⟨U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '⟩')
}

type Action = NonNullable<AgentPermissionRequest['actions']>[number]

/** Only an empty action list permits the standard pair. */
export function actionsFor(request: AgentPermissionRequest): readonly Action[] {
  if (request.actions?.length) return request.actions
  const accept = request.kind === 'tool' ? '允许一次' : '允许'
  return [
    { id: 'reject', label: '拒绝', behavior: 'deny', variant: 'danger', intent: 'dismiss' },
    { id: 'accept', label: accept, behavior: 'allow', variant: 'primary' },
  ]
}

function subject(request: AgentPermissionRequest, directory?: string) {
  const { detail, input } = request
  const tool = request.kind === 'tool'
  const shell = detail?.type === 'shell' ? detail : undefined
  const command = shell?.command ?? (!detail && tool && typeof input?.command === 'string' ? input.command : undefined)
  const title = request.title || (command === undefined ? request.name : '要运行这条命令吗？')
  const reason = request.description ?? input?.description
  const body = element('div', 'subject', element('strong', '', title))
  if (typeof reason === 'string') body.append(element('p', '', reason))
  if (detail?.type === 'edit') {
    body.append(diffView({
      ...detail,
      filePath: visibleCommand(detail.filePath),
      oldString: detail.oldString && visibleCommand(detail.oldString),
      newString: detail.newString && visibleCommand(detail.newString),
      unifiedDiff: detail.unifiedDiff && visibleCommand(detail.unifiedDiff),
    }))
  } else {
    const more = !detail && input && Object.keys(input).some(key => !['command', 'cwd', 'description'].includes(key))
    const text = command !== undefined && !more ? command : JSON.stringify(detail ?? input ?? {})
    body.append(element('pre', 'command', visibleCommand(text)))
  }
  const cwd = shell?.cwd ?? input?.cwd ?? directory
  if (tool && typeof cwd === 'string') body.append(element('div', 'cwd', '执行目录　' + visibleCommand(cwd)))
  return { body, title }
}

export function approvalCard(request: AgentPermissionRequest, directory: string | undefined, disabled: boolean,
  submitting: boolean, respond: (response: AgentPermissionResponse) => void) {
  if (request.kind === 'plan') return plan(request, disabled, respond)
  const { body, title } = subject(request, directory)
  const header = element('div', 'strip', element('span', 'approval-name', title),
    element('span', 'approval-status', submitting ? '正在提交…' : '等待审批'))
  const footer = element('div', 'answers')
  for (const action of actionsFor(request)) {
    const control = button(action.label, action.behavior, () => respond(action.behavior === 'allow'
      ? { behavior: 'allow', selectedActionId: action.id }
      : { behavior: 'deny', selectedActionId: action.id, message: 'Denied by user' }))
    if (action.variant) control.dataset.variant = action.variant
    if (action.intent) control.dataset.intent = action.intent
    control.disabled = disabled
    footer.append(control)
  }
  return { header, body, footer }
}
