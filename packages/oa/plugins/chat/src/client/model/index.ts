import { choices } from './choices/index.ts'
import { composer } from './composer/index.ts'
import { requests } from './requests/index.ts'
import { initial, session } from './session/index.ts'
import { timeline } from './timeline/index.ts'
import type { PluginConnection } from '@openatelier/frontend-plugin-kernel'
import type { ChatAddress, ChatApi, ChatModel, ChatState, Draft, PartEvents, PartHost } from './types.ts'

export type * from './types.ts'
export { canSend, canStop } from './composer/index.ts'
export { selectedProvider } from './choices/index.ts'

/** @param saved - Resolves once the draft is stored. A model without a tab stores nothing. */
export function createChatModel(options: Draft & ChatAddress = {}, saved?: () => Promise<void>): ChatModel {
  const listeners = new Set<() => void>()
  const parts: PartEvents[] = []
  let depth = 0
  let disposed = false
  const connection = session(host('session'), parts, batch)
  const history = timeline(connection.snapshot, (page, commit) => batch(() => {
    commit()
    input.page?.(page)
  }))
  const approvals = requests(connection.settle)
  const editor = composer(options, connection.created, connection.settle, connection.sent, connection.edited,
    connection.missingFolder, saved)
  const selection = choices(options)
  let state: ChatState = { session: initial(options.target, options.hostId), timeline: history.initial, requests: approvals.initial,
    composer: editor.initial, choices: selection.initial }

  // Listeners must see the entire event, never an agent with the previous turn's requests.
  function batch(change: () => void) {
    if (disposed) return
    const before = state
    depth++
    try { change() } finally {
      depth--
      if (!depth && before !== state) {
        for (const notify of listeners) {
          try { notify() } catch (error) { globalThis.reportError(error) }
        }
      }
    }
  }
  function host<K extends keyof ChatState>(key: K): PartHost<ChatState[K]> {
    return {
      read: () => state,
      api: () => connection.api(),
      write(change) { batch(() => { state = { ...state, [key]: { ...state[key], ...change } } }) },
    }
  }
  const thread = history.start(host('timeline'))
  const prompts = approvals.start(host('requests'))
  const input = editor.start(host('composer'))
  const picker = selection.start(host('choices'))
  parts.push(thread, prompts, input, picker)
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (!disposed) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    commands: { session: connection.commands, timeline: thread.commands, requests: prompts.commands,
      composer: input.commands, choices: picker.commands },
    connect: connection.connect, reconcile: connection.reconcile,
    receiveProviders(update) {
      if (state.session.connection === 'oa:ready') batch(() => picker.providers?.(update))
    },
    receiveAgent: connection.receive, recheckAgent: connection.recheck,
    reportConnectionFailure: connection.reportConnectionFailure,
    dispose() {
      disposed = true
      listeners.clear()
      return connection.dispose()
    },
  }
}

/** Follow the page's admission state for this model's lifetime, including failed handshakes. */
export function followConnection(model: ChatModel, api: ChatApi, connection: PluginConnection) {
  let active: AbortController | undefined
  return connection.subscribe((online, failure) => {
    if (online) {
      active = new AbortController()
      return model.connect(api, active.signal)
    }
    if (active) active.abort(failure)
    else if (failure) model.reportConnectionFailure(failure)
    active = undefined
  })
}
