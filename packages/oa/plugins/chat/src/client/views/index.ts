import type { ChatModel } from '../model/index.ts'
import { button, element } from './elements.ts'
import { createFrame } from './frame.ts'
import { composer } from './composer.ts'
import { feedback } from './feedback.ts'
import { transcript } from './transcript.ts'
import { styles } from './styles.ts'

/** The host owns model instances, connection lifetime and history navigation. */
export interface ChatActions {
  onNew(): void
  onClose(): void
  onReconnect(): void
}

function mountCard(container: HTMLElement, model: ChatModel, actions: ChatActions) {
  const frame = createFrame(() => actions.onClose())
  const editor = composer(model)
  const thread = transcript()
  const status = feedback(model, () => actions.onReconnect())
  frame.card.append(thread.root, editor.heading, status.root, editor.root)
  container.append(frame.card)
  function sync() {
    const state = model.getSnapshot()
    const following = thread.following()
    frame.update(state)
    thread.root.hidden = !state.target
    editor.update(state)
    status.update(state)
    thread.update(state, following)
  }
  const unsubscribe = model.subscribe(sync)
  sync()
  editor.input.focus({ preventScroll: true })
  return () => {
    unsubscribe()
    frame.card.remove()
  }
}

/**
 * Mount one standalone host without owning the shared connection.
 * @param root - Empty host supplied by the web entry.
 * @param actions - Page navigation and reconnection.
 * @returns Replace the visible model, or release just this view.
 */
export function mountChatPage(root: HTMLElement, actions: ChatActions) {
  const create = button('新建对话卡', 'create', () => actions.onNew(), 'general/add')
  create.append('新建对话卡')
  const page = element('div', 'page', create)
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  const fonts = [
    new FontFace('Inter Var', 'url(/fonts/inter-latin-wght-normal.woff2)', { weight: '100 900' }),
    new FontFace('JetBrains Mono Var', 'url(/fonts/jetbrains-mono-latin-wght-normal.woff2)', { weight: '100 800' }),
  ]
  for (const face of fonts) document.fonts.add(face)
  const host = element('div', 'oa-chat')
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.adoptedStyleSheets = [sheet]
  shadow.append(page)
  root.append(host)
  let release: (() => void) | undefined
  let disposed = false
  return {
    show(model: ChatModel | null) {
      if (disposed) return
      release?.()
      release = model ? mountCard(page, model, actions) : undefined
    },
    dispose() {
      if (disposed) return
      disposed = true
      release?.()
      release = undefined
      host.remove()
      for (const face of fonts) document.fonts.delete(face)
    },
  }
}
