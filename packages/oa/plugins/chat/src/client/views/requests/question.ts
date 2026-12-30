import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
import type { ChatCommands } from '../../model/index.ts'
import { unanswered, type QuestionForm } from '../../model/requests/question.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'

export function question(request: AgentPermissionRequest, initial: QuestionForm | undefined,
  disabled: boolean, commands: ChatCommands['requests']) {
  if (!initial) return {
    header: element('div', 'raw-heading', '提问原文'),
    body: element('pre', 'raw-question', JSON.stringify(request.input ?? request)),
    footer: element('div', 'raw-end'),
  }

  const dismiss = () => { void commands.answerQuestion(request.id, true) }
  const { questions, page, collapsed } = initial
  const q = questions[page]!
  const edit = (action: Parameters<typeof commands.editQuestion>[1]) => commands.editQuestion(request.id, action)
  const last = page === questions.length - 1
  const turn = (to: number) => edit({ type: 'page', page: to })
  const fold = button(collapsed ? '展开' : '收起', 'question-fold', () => edit({ type: 'collapse' }), 'chevron-down', 18)
  fold.setAttribute('aria-expanded', String(!collapsed))
  const close = button('不答了', 'question-close', dismiss, 'general/close', 16)
  const header = element('div', 'question-head',
    element('div', '', element('small', '', q.header), element('strong', '', q.question)), fold, close)
  const body = element('div', 'question-options')
  const footer = element('div', 'question-foot')
  body.hidden = footer.hidden = collapsed
  const rows = q.options.map((option, index) => {
    const row = button(option.label, 'question-option', () => edit({ type: 'pick', index }))
    const mark = q.multiSelect ? element('i', 'question-box', icon('check', 13)) : element('i', '', String(index + 1))
    const label = element('span', '', element('b', '', option.label))
    if (option.description) label.append(element('small', '', option.description))
    if (option.preview) label.append(element('pre', '', option.preview))
    row.replaceChildren(mark, label)
    row.setAttribute('role', q.multiSelect ? 'checkbox' : 'radio')
    row.disabled = disabled
    body.append(row)
    return row
  })
  const input = element('input', 'question-input')
  if (q.writable) {
    input.type = q.secret ? 'password' : 'text'
    input.autocomplete = 'off'
    input.disabled = disabled
    input.placeholder = q.placeholder || '输入你的答案'
    input.setAttribute('aria-label', input.placeholder)
    input.oninput = () => edit({ type: 'write', text: input.value })
    const mark = q.multiSelect ? element('i', 'question-box', icon('check', 13)) : element('i', '', icon('square-pen', 13))
    body.append(element('label', 'question-option own', mark, input))
  }
  if (questions.length > 1) {
    const back = button('上一题', 'question-prev', () => turn(page - 1), 'chevron-down', 16)
    const next = button('向后翻一题', 'question-next', () => turn(page + 1), 'chevron-down', 16)
    back.disabled = disabled || page === 0
    next.disabled = disabled || last
    footer.append(back, element('span', 'question-count', (page + 1) + '/' + questions.length), next)
  }
  // In the footer it is read before anything is typed, without scrolling and next to whatever is still missing.
  if (q.secret) footer.append(element('span', 'question-kept', '输入时不显示。交出去以后，会留在对话记录里。'))
  const missing = element('span', 'question-missing')
  const primary = button(last ? '提交' : '下一题', 'allow', () => {
    if (last) void commands.answerQuestion(request.id)
    else turn(page + 1)
  })
  footer.append(missing, primary)
  fold.disabled = close.disabled = disabled

  function update(form: QuestionForm) {
    const answer = form.answers[page]!
    rows.forEach((row, i) => row.setAttribute('aria-checked', String(answer.picked.includes(i))))
    if (input.value !== answer.text) input.value = answer.text
    const empty = unanswered(form)
    primary.disabled = disabled || (last ? !!empty.length : empty.includes(page + 1))
    const unfinished = last && questions.length > 1 && empty.length > 0
    missing.textContent = unfinished ? '第 ' + empty.join('、') + ' 题还没答' : ''
    missing.title = missing.textContent
    missing.hidden = !unfinished
  }
  update(initial)
  body.tabIndex = -1
  body.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || disabled) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) primary.click()
      return
    }
    if (event.target === input || !rows.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const index = rows.findIndex(row => row === event.target)
      const row = rows[event.key === 'ArrowDown' ? index + 1 : Math.max(index - 1, 0)]
      if (!row) {
        input.focus()
        return
      }
      row.focus()
      if (!q.multiSelect && row.getAttribute('aria-checked') !== 'true') row.click()
    } else if (/^[1-9]$/u.test(event.key) && !event.repeat) {
      event.preventDefault()
      const row = rows[Number(event.key) - 1]
      row?.focus()
      row?.click()
    }
  }
  return { header, body, footer, update }
}
