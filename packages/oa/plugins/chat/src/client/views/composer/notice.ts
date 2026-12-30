import { missingDefault, openingFor } from '../../model/choices/index.ts'
import { savedAttachments } from './attachments/index.ts'
import { selectedProvider, type ChatViewModel, type ChatState } from '../../model/index.ts'
import { canRestore, failedFirst, failureText, hasTwoDrafts, waitingMessages } from '../../model/composer/index.ts'
import { unavailableReason } from '../../model/choices/catalog.ts'
import { button, element } from '../elements.ts'
import { outcomeWords } from '../thread/turns.ts'
import { providerName } from '../pickers/models.ts'

function providerProblem({ session, choices }: ChatState) {
  if (session.agent) return
  if (choices.error) return choices.error.message
  const provider = selectedProvider(choices)
  if (!provider) return choices.loading ? undefined : '提供方暂不可用'
  const entry = choices.providers?.entries.find(item => item.provider === provider)
  const reason = entry && entry.status !== 'loading' && unavailableReason(entry)
  return reason ? providerName(entry) + ' · ' + reason : undefined
}

/** Stands where the reply to a first message would be, and looks like the end of any other turn that failed. */
export function firstFailure(model: ChatViewModel) {
  const { retryInitial, restoreUnsent, discardUnsent } = model.commands.composer
  const failed = () => failedFirst(model.getSnapshot()).at(-1)?.id
  const outcome = element('div', 'summary', outcomeWords.failed)
  const message = element('div', 'markdown')
  const again = button('重试第一句', '', () => { void retryInitial() })
  const restore = button('放回输入框', '', () => restoreUnsent(failed()))
  const drop = button('去掉', '', () => discardUnsent(failed()))
  const root = element('div', 'assistant', outcome, message, element('div', 'actions', again, restore, drop))
  root.setAttribute('role', 'status')
  function update(state: ChatState) {
    const { session, composer } = state
    const first = failedFirst(state).at(-1)
    if (!first) return
    message.textContent = failureText(first)
    outcome.hidden = first.step !== 'failed'
    again.hidden = first.id === composer.unchecked || session.connection !== 'oa:ready'
    // While the providers are being checked nothing can be created, and pressing it would do nothing.
    again.disabled = !openingFor(state) || composer.sending || hasTwoDrafts(composer)
    restore.disabled = !canRestore(composer)
    drop.disabled = composer.sending
  }
  return { root, update }
}

export function notice(model: ChatViewModel, reconnect: () => void) {
  const root = element('div', 'notice')
  root.setAttribute('role', 'status')
  let previous = ''
  function update(state: ChatState, decision: string) {
    const { session, composer, timeline } = state
    const first = failedFirst(state)
    const online = session.connection === 'oa:ready'
    const { choices } = state
    const missingFolder = missingDefault({ session, choices })
    const unavailable = providerProblem(state)
    let text = ''
    let retry: (() => void) | undefined
    if (!online) {
      if (!session.error) text = session.bootstrap ? '正在连接…' : '正在准备对话…'
      else if (session.error.code === 'oa:error.unauthorized') text = '登录已过期，请重新打开 OpenAtelier。'
      else if (session.error.code !== 'oa:page.reload') {
        text = '重新连接中 · ' + session.error.message
        retry = () => {
          reconnect()
          void model.commands.session.refresh()
        }
      }
    } else if (missingFolder) {
      text = '默认文件夹不在了\n' + missingFolder
      retry = () => { void model.commands.session.refresh() }
    } else if (composer.stopError) text = composer.stopError.message
    else if (composer.error) text = composer.error.message
    else if (unavailable) {
      text = unavailable
      retry = () => { void model.commands.choices.refreshProviders() }
    }
    const blocked = hasTwoDrafts(composer)
    const warning = blocked ? '上面还有两句没处理，先放回或去掉' : ''
    const waiting = waitingMessages(composer).filter(message => !first.includes(message))
    const [saved] = waiting
    const lines = waiting.map(({ step, text }) => step === 'unsent' || step === 'failed' ? text : '没确认 · ' + text)
    const setting = choices.settingError?.message ?? choices.notice?.message
    const message = [decision, text, ...lines, setting, session.restoreError?.message,
      composer.queueError?.message, timeline.error?.message, warning].filter(Boolean).join('\n')
    const canDiscard = !!saved && !composer.sending
    const isMovable = canRestore(composer)
    const key = JSON.stringify([message, online, !!retry, isMovable, canDiscard, saved])
    if (key === previous) return
    previous = key
    root.replaceChildren()
    if (message || saved) {
      const details = element('span', '', message)
      if (saved?.attachments.length) details.append(savedAttachments(saved))
      root.append(details)
    }
    if (saved) {
      const restore = button('放回输入框', '', () => model.commands.composer.restoreUnsent(saved.id))
      restore.disabled = !isMovable
      root.append(restore)
    }
    if (canDiscard) root.append(button('去掉', '', () => model.commands.composer.discardUnsent(saved.id)))
    if (retry) root.append(button(online ? '重新核对' : '重新连接', '', retry))
  }
  return { root, update }
}
