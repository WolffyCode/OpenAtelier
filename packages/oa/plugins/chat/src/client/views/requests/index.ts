import { notice } from '../composer/notice.ts'
import type { ChatModel, ChatState } from '../../model/index.ts'
import { button, element } from '../elements.ts'

/** Expose direction overrides and invisible formatting in a command before a decision. */
export function visibleCommand(command: string) {
  return command.replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]/gu, character =>
    '⟨U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '⟩')
}

type DecisionState = ChatState['requests']

/** The model owns the result's lifetime, including a decision delivered after turn completion. */
export function decisionText({ result, pending }: DecisionState): string {
  if (pending.length) return ''
  switch (result?.resolution.behavior) {
    case 'allow': return '已允许一次'
    case 'deny': return '已拒绝'
    default: return ''
  }
}

export function feedback(model: ChatModel, reconnect: () => void) {
  const root = element('div', 'feedback')
  const approval = element('section', 'approval')
  const message = notice(model, reconnect)
  root.append(approval, message.root)
  let last: ChatState | undefined

  function update(state: ChatState) {
    const request = state.requests.pending[0]
    const online = state.session.connection === 'oa:ready'
    if (state.requests !== last?.requests || state.composer.stopping !== last?.composer.stopping ||
      last?.session.connection !== state.session.connection) {
      approval.replaceChildren()
      if (request) {
        const responding = Object.hasOwn(state.requests.submitting, request.id)
        const details = request.input
        const command = element('pre', 'command', visibleCommand(typeof details?.command === 'string' ? details.command : JSON.stringify(details ?? {})))
        const heading = element('div', 'strip', responding ? '正在提交…' : '等待审批')
        const answer = (behavior: 'allow' | 'deny') => {
          const positive = behavior === 'allow'
          const control = button(positive ? '允许一次' : '拒绝', positive ? 'allow' : 'deny', () => {
            if (model.getSnapshot().requests.pending[0] !== request) return
            void model.commands.requests.respond(request.id, positive
              ? { behavior, selectedActionId: 'accept' }
              : { behavior, selectedActionId: 'reject', message: 'Denied by user' })
          })
          control.disabled = responding || !online || state.composer.stopping
          return control
        }
        const reason = details?.description ?? request.description
        const cwd = details?.cwd ?? state.session.agent?.cwd
        const content = element('div', 'subject', element('strong', '', typeof details?.command === 'string' ? '要运行这条命令吗？' : request.name))
        if (typeof reason === 'string') content.append(element('p', '', reason))
        content.append(command)
        if (typeof cwd === 'string') content.append(element('div', 'cwd', '执行目录　' + visibleCommand(cwd)))
        approval.append(heading, content, element('div', 'answers', answer('deny'), answer('allow')))
      }
    }
    last = state
    message.update(state, decisionText(state.requests))
  }
  return { root, update }
}
