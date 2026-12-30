import { chatIcon, chatChildDeclaration, chatTileDeclaration } from '../../manifest.ts'
import type { ChatAddress, ChatViewModel, ChatState } from '../model/index.ts'
import { failedFirst, working } from '../model/composer/index.ts'
import { element } from './elements.ts'
import { composer } from './composer/index.ts'
import { firstFailure } from './composer/notice.ts'
import { feedback } from './requests/index.ts'
import { transcript } from './thread/transcript.ts'
import { styles } from './styles.ts'
import type { ChatViewActions } from './types.ts'

export type * from './types.ts'

export const chatTile = {
  kind: 'oa:chat', label: chatTileDeclaration.label, glyph: chatTileDeclaration.icon, color: chatIcon.color,
  same(present: ChatAddress, incoming: ChatAddress) {
    const a = present.target
    const b = incoming.target
    return !!a && !!b && a.agentId === b.agentId && present.hostId === incoming.hostId
  },
} as const
/** Only an independently addressed child agent can open as a conversation. */
export const childLink = {
  ...chatChildDeclaration, color: chatIcon.color, rule: 'pin',
  accepts: (target: { kind: string }) => target.kind === chatTile.kind,
} as const

/** State shown in every tab for an agent, including tabs outside the current canvas. */
export function chatStatus(state: ChatState): string {
  if (state.session.error?.code === 'oa:error.not-found' || state.session.error?.code === 'oa:error.forbidden') return '打不开'
  if (state.session.connection === 'oa:offline') return '不在线'
  if (state.requests.pending.length) return '等你批准'
  if (working(state)) return '执行中'
  if (failedFirst(state).length || state.session.error || state.composer.error || state.composer.stopError ||
    state.choices.error || state.timeline.error || state.timeline.turn?.type === 'turn_failed') return '出错'
  return ''
}

/** Each view has an independent reading position and input selection. Agent observation belongs to the model. */
export function mountChatContent(container: HTMLElement, model: ChatViewModel, actions: ChatViewActions) {
  const host = element('div', 'oa-chat')
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.adoptedStyleSheets = [sheet]
  // Only the view that sent goes to the end. Others of the same conversation stay where they are read.
  const editor = composer(model, actions.chat, () => thread.toEnd())
  const failure = firstFailure(model)
  const thread = transcript({
    firstFailure: failure.root,
    reading: actions.reading, onRead: actions.onRead,
    // What is registered can change while the card is open.
    context: {
      get actions() { return actions.chat },
      get serverId() { return model.getSnapshot().session.bootstrap?.instanceId },
    },
    loadOlder: () => { void model.commands.timeline.loadOlder() },
  })
  const status = feedback(model, actions.onReconnect, host, editor)
  shadow.append(thread.root, editor.heading, status.root, editor.root)
  container.append(host)
  let frame = 0
  let drawing = 0
  let outgoing: ChatState['composer']['outgoing'] | undefined
  let disposed = false
  let connection: ChatState['session']['connection'] | undefined
  function restore() {
    if (disposed) return
    if (host.clientWidth) {
      editor.resize()
      status.resized()
    }
    thread.restore()
  }
  function sync() {
    const state = model.getSnapshot()
    // It can be lost and back within a frame, so what is drawn does not tell.
    const isConnectedNow = connection !== 'oa:ready' && state.session.connection === 'oa:ready'
    connection = state.session.connection
    if (isConnectedNow) thread.reconnected()
    editor.update(state)
    thread.root.hidden = !editor.heading.hidden
    status.update(state)
    failure.update(state)
    // Paint the user's own submission immediately, even while the reply is streaming.
    const changed = outgoing !== state.composer.outgoing
    outgoing = state.composer.outgoing
    if (changed && outgoing.length) return draw()
    // Several pieces of a reply can arrive within a frame. Only what they add up to is drawn.
    if (!drawing) drawing = requestAnimationFrame(draw)
  }
  function draw() {
    cancelAnimationFrame(drawing)
    drawing = 0
    thread.update(model.getSnapshot())
  }
  const unsubscribe = model.subscribe(sync)
  // The network can be lost and back before the connection notices.
  window.addEventListener('online', thread.reconnected)
  const observer = new ResizeObserver(restore)
  observer.observe(host)
  sync()
  draw()
  return {
    drop: editor.drop,
    focus() { status.resized(); status.focus() },
    onShow() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(restore)
    },
    onHide() {
      thread.leave()
      // Out of the page a dialog is no longer above it, and would come back as a part of the card that Escape does not close.
      for (const dialog of shadow.querySelectorAll('dialog')) dialog.close()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      cancelAnimationFrame(drawing)
      observer.disconnect()
      status.dispose()
      thread.dispose()
      editor.dispose()
      unsubscribe()
      window.removeEventListener('online', thread.reconnected)
      host.remove()
    },
  }
}

export { displayRows, type ChatRow } from './thread/rows.ts'
