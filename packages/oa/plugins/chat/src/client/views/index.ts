import { chatIcon, chatChildDeclaration, chatTileDeclaration } from '../../manifest.ts'
import type { ChatModel, ChatState, ChatTarget } from '../model/index.ts'
import { element } from './elements.ts'
import { composer } from './composer/index.ts'
import { feedback } from './requests/index.ts'
import { transcript } from './thread/transcript.ts'
import { styles } from './styles.ts'

type Addressable = { target?: ChatTarget | undefined }

export const chatTile = {
  kind: 'oa:chat', label: chatTileDeclaration.label, glyph: chatTileDeclaration.icon, color: chatIcon.color,
  same(present: Addressable, incoming: Addressable) {
    const a = present.target
    const b = incoming.target
    return !!a && !!b && a.agentId === b.agentId && a.instanceId === b.instanceId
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
  if (state.timeline.running) return '执行中'
  if (state.composer.sending && !state.session.agent) return '正在开'
  if (state.session.error || state.composer.error || state.composer.stopError || state.choices.error || state.timeline.error ||
    state.timeline.turn?.type === 'turn_failed') return '出错'
  return ''
}

/** Each view has an independent reading position and input selection. Agent observation belongs to the model. */
export function mountChatContent(container: HTMLElement, model: ChatModel, actions: {
  onReconnect(): void
  onRead(scroll?: number): void
  scroll?: number
}) {
  const host = element('div', 'oa-chat')
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.adoptedStyleSheets = [sheet]
  const editor = composer(model)
  const thread = transcript()
  const status = feedback(model, actions.onReconnect)
  shadow.append(thread.root, editor.heading, status.root, editor.root)
  container.append(host)
  let top = actions.scroll
  let frame = 0
  let disposed = false
  function remember() {
    if (!thread.root.clientHeight) return
    const scroll = thread.following() ? undefined : Math.max(0, thread.root.scrollTop)
    if (scroll !== top) {
      top = scroll
      actions.onRead(scroll)
    }
  }
  thread.root.onscroll = remember
  function restore() {
    if (disposed || !host.clientWidth) return
    editor.resize()
    if (thread.root.clientHeight) thread.root.scrollTop = top ?? thread.root.scrollHeight
  }
  function sync() {
    const state = model.getSnapshot()
    const following = top === undefined && thread.following()
    thread.root.hidden = !state.session.target
    editor.update(state)
    status.update(state)
    thread.update(state, following)
    if ((state.timeline.pages.length || state.timeline.live.length) && top !== undefined &&
      thread.root.clientHeight && thread.root.scrollTop === 0) {
      thread.root.scrollTop = top
    }
  }
  const unsubscribe = model.subscribe(sync)
  const observer = new ResizeObserver(restore)
  observer.observe(host)
  sync()
  return {
    focus() { editor.input.focus({ preventScroll: true }) },
    onShow() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(restore)
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      thread.root.onscroll = null
      unsubscribe()
      host.remove()
    },
  }
}

export { displayRows, type ChatRow } from './thread/rows.ts'
