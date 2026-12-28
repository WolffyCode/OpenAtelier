import type { ChatModel, ChatState } from '../model/index.ts'
import { button, element } from './elements.ts'

/** Expose direction overrides and invisible formatting in a command before a decision. */
export function visibleCommand(command: string) {
  return command.replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]/gu, character =>
    '⟨U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '⟩')
}

type DecisionState = Pick<ChatState, 'permissionResult' | 'permissions'>

/** The model owns the result's lifetime, including a decision delivered after turn completion. */
export function decisionText({ permissionResult, permissions }: DecisionState): string {
  if (permissions.length) return ''
  switch (permissionResult?.resolution.behavior) {
    case 'allow': return '已允许一次'
    case 'deny': return '已拒绝'
    default: return ''
  }
}

export function feedback(model: ChatModel, reconnect: () => void) {
  const root = element('div', 'feedback')
  const approval = element('section', 'approval')
  const message = element('div', 'notice')
  message.setAttribute('role', 'status')
  root.append(approval, message)
  let last: ChatState | undefined
  let text = ''
  function update(state: ChatState) {
    const prompt = state.permissions[0]
    const online = state.connection === 'oa:ready'
    if (prompt !== last?.permissions[0] || state.stopping !== last?.stopping || last?.connection !== state.connection) {
      approval.replaceChildren()
      if (prompt?.supported && typeof prompt.request.input?.command === 'string') {
        const { request, responding } = prompt
        const details = request.input
        const command = element('pre', 'command', visibleCommand(prompt.request.input.command))
        const heading = element('div', 'strip', responding ? '正在提交…' : '等待审批')
        const answer = (behavior: 'allow' | 'deny') => {
          const positive = behavior === 'allow'
          const control = button(positive ? '允许一次' : '拒绝', positive ? 'allow' : 'deny', () => {
            if (model.getSnapshot().permissions[0] === prompt) void model.respond(request.id, { behavior })
          })
          control.disabled = responding || !online || state.stopping
          return control
        }
        const reason = details?.description ?? request.description
        const cwd = details?.cwd ?? state.agent?.cwd
        const content = element('div', 'subject', element('strong', '', '要运行这条命令吗？'))
        if (typeof reason === 'string') content.append(element('p', '', reason))
        content.append(command)
        if (typeof cwd === 'string') content.append(element('div', 'cwd', '执行目录　' + visibleCommand(cwd)))
        approval.append(heading, content, element('div', 'answers', answer('deny'), answer('allow')))
      }
    }
    last = state
    let notice = ''
    let retry: (() => void) | undefined
    if (state.connection === 'oa:offline') {
      notice = state.error?.message ?? '后台不在线'
      retry = reconnect
    } else if (!online) {
      notice = '正在连接…'
      if (state.error) retry = () => { void model.refresh() }
    } else if (state.pending?.unconfirmed || state.error?.code === 'oa:error.unconfirmed') {
      notice = '结果待确认，请先核对记录。'
      if (state.pending?.text) notice += '\n' + state.pending.text
      retry = () => { void model.refresh() }
    } else if (prompt && !prompt.supported) notice = '暂不支持这项请求，请停止本轮后继续。'
    else if (state.error) {
      notice = state.error.message
      if (!state.sending && !state.running) retry = () => { void model.refresh() }
    } else if (state.pending) notice = '发送中…'
    else if (!state.provider || !state.bootstrap?.providers.some(p => p.id === state.provider && p.available) ||
      state.agent?.providerUnavailable) {
      notice = '提供方暂不可用'
      retry = () => { void model.refresh() }
    } else if (state.unsupported) notice = '暂不支持的事件 · ' + state.unsupported
    const decision = decisionText(state)
    if (decision) notice = notice ? decision + '\n' + notice : decision
    const key = [notice, state.connection, Boolean(retry)].join('/')
    if (text === key) return
    text = key
    message.replaceChildren()
    if (notice) message.append(element('span', '', notice))
    if (retry) message.append(button(online ? '重新核对' : '重新连接', '', retry))
  }
  return { root, update }
}
