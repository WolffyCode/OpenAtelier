import type { RemoteError } from '@openatelier/contracts-backend'
import { overtaken } from '../../model/requests/index.ts'
import { requestLayout } from './layout.ts'
import { pointerGuard } from './pointer.ts'
import { approvalCard } from './approval.ts'
import { question } from './question.ts'
import { notice } from '../composer/notice.ts'
import type { ChatViewModel as ChatModel, ChatState } from '../../model/index.ts'
import { element } from '../elements.ts'

type DecisionState = ChatState['requests']
type Request = DecisionState['pending'][number]

function isSubmitting(state: ChatState, request: Request) {
  return Object.hasOwn(state.requests.submitting, request.id)
}

/** The model owns the result's lifetime, including a decision delivered after turn completion. */
export function decisionText({ result, pending, resultKind, dismissed, failures }: DecisionState): string {
  const rejected = Object.entries(failures).filter(([id, error]) => overtaken(error) && !pending.some(item => item.id === id))
  if (rejected.length) return rejected.map(([, error]) => failureText(error)).join('\n')
  if (pending.length) return ''
  if (!result) return ''
  const allowed = result.resolution.behavior === 'allow'
  if (resultKind === 'question') return allowed && !dismissed ? '已回答' : '没有回答'
  if (resultKind === 'plan') return allowed ? '已同意计划' : '没有同意计划'
  switch (result.resolution.behavior) {
    case 'allow':
      switch (result.resolution.selectedActionId) {
        case 'mcp_persist_session': return '这段对话都已允许'
        case 'mcp_persist_always': return '已设为永远允许'
        case 'accept': return '已允许一次'
        default: return '已允许'
      }
    case 'deny': return '已拒绝'
    default: return ''
  }
}

const unconfirmed = ['DAEMON_REQUEST_TIMEOUT', 'oa:error.timeout']
const dropped = ['DAEMON_CONNECTION_LOST', 'oa:error.disconnected', 'oa:error.offline', 'oa:error.cancelled']

/** Answers stay on the card after a failure. Say what happened and whether submitting again makes sense. */
export function failureText(error: RemoteError) {
  const { code = '', message } = error
  if (unconfirmed.includes(code)) return '15 秒没有回音，无法确认是否交成。仍在等你时可以再交一次。'
  if (dropped.includes(code)) return '连接断了，无法确认是否交成。重连后仍在等你时可以再交一次。'
  if (code === 'oa:error.unconfirmed' || code === 'oa:error.conflict' || error.outcome === 'unknown') {
    return '无法确认是否交成。仍在等你时可以再交一次。'
  }
  if (overtaken(error)) return '这次回答未被接受 · ' + message
  return '没交成 · ' + message
}

/**
 * A request can disappear while its view is hidden. The first focus after touching it must stop at
 * the frame, even after a remount. Once the user leaves that frame, a later visit can resume the draft.
 */
const answering = new WeakSet<ChatModel>()

export function feedback(model: ChatModel, reconnect: () => void, host: HTMLElement, editor: {
  root: HTMLElement
  input: HTMLTextAreaElement
}) {
  const root = element('div', 'feedback')
  const list = element('div', 'request-list')
  const message = notice(model, reconnect)
  root.tabIndex = -1
  const layout = requestLayout(host, editor.root, editor.input, root, list)
  root.onkeydown = (event) => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
    const collapse = list.querySelector<HTMLButtonElement>('.plan-expanded .plan-expand')
    if (!collapse) return
    event.preventDefault()
    event.stopPropagation()
    collapse.click()
  }
  root.append(list, message.root)
  list.addEventListener('pointerdown', () => { answering.add(model) })
  // The card itself also gets the focus without the user.
  list.addEventListener('focusin', ({ target }) => { if (target instanceof Element && !target.matches('.approval')) answering.add(model) })
  editor.root.addEventListener('focusin', () => { answering.delete(model) })

  const cards = new Map<string, ReturnType<typeof requestCard>>()
  const guard = pointerGuard(list)
  let displayed: DecisionState | undefined
  let unavailable = false

  function update(state: ChatState) {
    const blocked = state.session.connection !== 'oa:ready' || state.composer.stopping
    const arrivals = displayed?.pending !== state.requests.pending
    const before = arrivals ? guard.before() : undefined
    message.update(state, decisionText(state.requests))
    if (displayed === state.requests && unavailable === blocked) return
    displayed = state.requests
    unavailable = blocked
    const pending = state.requests.pending
    const requests = new Map(pending.map(item => [item.id, item]))
    let changed = false
    let lostFocus = false
    for (const [id, card] of cards) {
      if (requests.has(id)) continue
      if (card.root.matches(':focus-within')) lostFocus = true
      guard.removed(card.root)
      card.root.remove()
      cards.delete(id)
      changed = true
    }
    list.classList.toggle('multiple', requests.size > 1)
    // Grow away from the edge where the existing cards are anchored. A view that is built anew puts the newest on top as well.
    const isTopAnchored = editor.root.inert
    for (const request of requests.values()) {
      let card = cards.get(request.id)
      if (!card) {
        card = requestCard(model, layout)
        cards.set(request.id, card)
        list.insertBefore(card.root, isTopAnchored ? null : list.firstChild)
        changed = true
      }
      if (card.update(state, request, blocked)) changed = true
    }
    if (changed) layout.changed()
    if (before && changed) guard.changed(before)
    if (lostFocus) layout.focusFrame()
    if (!pending.length && root.matches(':focus-within')) answering.delete(model)
  }
  return {
    root, update, resized: layout.resized,
    focus() {
      if (root.matches(':focus-within')) return
      if (editor.root.inert || answering.has(model)) {
        layout.focusCard()
        if (!cards.size) answering.delete(model)
      } else editor.input.focus({ preventScroll: true })
    },
    dispose() { guard.dispose(); layout.dispose() },
  }
}

function requestCard(model: ChatModel, layout: ReturnType<typeof requestLayout>) {
  const approval = element('section', 'approval')
  approval.tabIndex = -1
  let previous: Request | undefined
  let prior: ReturnType<DecisionState['forms']['get']>
  let current: ReturnType<typeof question> | undefined
  let locked = false
  let submitting = false

  /** The reason lies in the text and scrolls with it, so it cannot squeeze out the buttons or the request itself. */
  function explain(text: string) {
    const body = approval.querySelector<HTMLElement>('.request-body')
    const shown = body?.querySelector<HTMLElement>(':scope > .failure')
    if (!body || (shown?.textContent ?? '') === text) return false
    shown?.remove()
    if (text) {
      const reason = element('p', 'failure', text)
      reason.setAttribute('role', 'alert')
      body.prepend(reason)
      body.scrollTop = 0
    }
    return true
  }

  function update(state: ChatState, request: Request, blocked: boolean) {
    const form = state.requests.forms.get(request.id)
    const busy = isSubmitting(state, request)
    const same = previous === request && locked === (busy || blocked) && submitting === busy
    const samePage = prior?.page === form?.page && prior?.collapsed === form?.collapsed
    let fit = request !== previous || !samePage
    if (same && current?.update && form && samePage) {
      if (form !== prior) current.update(form)
    } else if (!same || form !== prior) {
      const focused = approval.matches(':focus-within')
      if (approval.querySelector('.plan-expanded')) fit = true
      locked = busy || blocked
      submitting = busy
      current = request.kind === 'question' ? question(request, form, locked, model.commands.requests) : undefined
      const { header, body, footer } = current ?? approvalCard(request, state.session.agent?.cwd, locked, submitting, (response) => {
        if (!model.getSnapshot().requests.pending.includes(request)) return
        void model.commands.requests.respond(request.id, response)
      })
      body.classList.add('request-body')
      approval.replaceChildren(header, body, footer)
      approval.classList.toggle('operation', body.classList.contains('subject'))
      approval.classList.toggle('unreadable', body.classList.contains('raw-question'))
      approval.setAttribute('aria-busy', String(submitting))
      header.querySelector('.plan-expand')?.addEventListener('click', () => {
        layout.fit()
        approval.scrollTop = 0
      })
      if (focused && request === previous && form && !locked && !samePage) {
        if (form.collapsed) header.querySelector('button')?.focus()
        else body.focus({ preventScroll: true })
      }
      if (focused && !approval.matches(':focus-within')) layout.focusFrame()
    }
    previous = request
    prior = form
    const failure = Object.hasOwn(state.requests.failures, request.id) && state.requests.failures[request.id]
    if (explain(failure ? failureText(failure) : '') && failure) {
      approval.scrollTop = approval.querySelector<HTMLElement>('.failure')!.offsetTop - approval.offsetTop
    }
    return fit
  }
  return { root: approval, update }
}
