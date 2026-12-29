import type { ChatModel, ChatState } from '../../model/index.ts'
import { button, element } from '../elements.ts'

export function notice(model: ChatModel, reconnect: () => void) {
  const root = element('div', 'notice')
  root.setAttribute('role', 'status')
  let previous = ''
  function update({ session, requests, choices, composer, timeline }: ChatState, decision: string) {
    const online = session.connection === 'oa:ready'
    const request = requests.pending[0]
    const failure = request && requests.failures[request.id]
    let text = ''
    let retry: (() => void) | undefined
    if (!online) {
      text = session.error ? '重新连接中 · ' + session.error.message : '正在连接…'
      if (session.error) retry = () => {
        reconnect()
        void model.commands.session.refresh()
      }
    } else if (failure) text = failure.message
    else if (composer.stopError) text = composer.stopError.message
    else if (composer.error) text = composer.error.message
    else if (composer.pending) text = composer.sending ? '发送中…' : '等待回执 · ' + composer.pending
    else if (!session.agent && (choices.error || !choices.draft.provider)) {
      text = choices.error?.message ?? '提供方暂不可用'
      retry = () => { void model.commands.choices.refreshProviders() }
    }
    const message = [decision, text, composer.unsent, timeline.error?.message].filter(Boolean).join('\n')
    const retryFirst = !session.target && !composer.sending && !!(composer.pending ?? composer.unsent)
    const key = JSON.stringify([message, online, !!retry, composer.unsent, retryFirst])
    if (key === previous) return
    previous = key
    root.replaceChildren()
    if (message) root.append(element('span', '', message))
    if (retryFirst && online) root.append(button('重试第一句', '', () => { void model.commands.composer.retryInitial() }))
    if (composer.unsent) root.append(button('放回输入框', '', model.commands.composer.restoreUnsent))
    if (retry) root.append(button(online ? '重新核对' : '重新连接', '', retry))
  }
  return { root, update }
}
