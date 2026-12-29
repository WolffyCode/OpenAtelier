import { choices } from './choices/index.ts'
import { composer } from './composer/index.ts'
import { requests } from './requests/index.ts'
import { initial, session } from './session/index.ts'
import { timeline } from './timeline/index.ts'
import type { ChatModel, ChatState, ChatTarget, Draft, PartHandle, PartHost } from './types.ts'

export type * from './types.ts'
export { canSend, canStop } from './composer/index.ts'

export function createChatModel(options: Draft & { target?: ChatTarget } = {}): ChatModel {
  const listeners = new Set<() => void>()
  const parts: PartHandle<unknown>[] = []
  let depth = 0
  let disposed = false
  const connection = session(host('session'), parts, batch)
  const history = timeline(connection.fail, connection.snapshot)
  const approvals = requests(connection.settle)
  const editor = composer(options, connection.created, connection.settle, approvals.sent)
  const selection = choices(options.provider)
  let state: ChatState = { session: initial(options.target), timeline: history.initial, requests: approvals.initial,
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
      backend: () => connection.backend(),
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
    reportConnectionFailure: connection.reportConnectionFailure,
    dispose() {
      disposed = true
      listeners.clear()
      return connection.dispose()
    },
  }
}
