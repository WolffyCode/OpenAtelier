/**
 * A component plugin written against the public contracts only: it registers a kind, creates cards and mounts a body.
 */
import { useMemo } from 'react'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { HostObservable, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CanvasComponentType, ConversationTarget } from '@openatelier/canvas/client/contract'
import { CHAT_KIND, type ChatContentInfo, type ChatKind, type ChatState, type ConversationTargetDefinition } from '@openatelier/component-chat/client/contract'
import type {} from '@openatelier/shell/client/contract'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

const sessionTargetSchema: z.ZodType<Extract<ConversationTarget, { readonly type: 'session' }>> = z.object({
  type: z.literal('session'),
  session: z.string().transform(value => brandString<OaSessionId>(value)),
  parent: z.string().transform(value => brandString<OaSessionId>(value)).optional(),
}).transform(({ type, session, parent }) => parent === undefined ? { type, session } : { type, session, parent })

export const sessionTarget: ConversationTargetDefinition = {
  type: 'session',
  schema: sessionTargetSchema,
  identity: target => target.session,
  pluginLabel: () => 'OpenAtelier',
}

const chatStateSchema: z.ZodType<ChatState> = z.object({ target: sessionTargetSchema })

export const chatType: CanvasComponentType<ChatKind> = {
  implementation: '@openatelier/component-chat#chat',
  kind: CHAT_KIND,
  label: () => 'Chat',
  glyph: 'g-chat',
  color: 'sky',
  order: 10,
  defaultSize: { w: 560, h: 720 },
  minSize: { w: 260, h: 180 },
  host: 'per-host',
  multiple: true,
  state: chatStateSchema,
  identity: state => `${state.target.type}:${state.target.session}`,
  accepts: {
    'openatelier.core/conversation': target => ({ target: target.target }),
  },
}

/** The body reads hooks only, never `ctx`. */
export function ChatBody({ useComponentInfo, renderSlot }: PropsRuntime<'canvas.component.body'> & PropsRenderSlots<'oa.chat.content'>) {
  const info = useComponentInfo<ChatKind>()
  const session: OaSessionId = info.component.state.target.session
  const source = useMemo<HostObservable<ChatContentInfo>>(() => {
    const value: ChatContentInfo = {
      target: info.component.state.target,
      host: info.component.hostId,
      component: info.component,
      focus: info.actions,
      replaceTarget: (next) => { info.actions.setState({ target: next }) },
    }
    return { getSnapshot: () => value, subscribe: () => () => {} }
  }, [info])
  return <div data-session={session}>{renderSlot('oa.chat.content', {}, { entryKey: 'dsh-session', hookContext: source })}</div>
}

export function registerChat(ctx: Context, createSession: (exclude: readonly OaSessionId[]) => Promise<OaSessionId>): void {
  // A grid's chat icon makes a new Session; the canvas shows the tab being made meanwhile.
  const start = async (): Promise<ChatState> => ({ target: { type: 'session', session: await createSession([]) } })
  ctx.effect(() => ctx.canvas.registerType({ ...chatType, start }), 'component-chat: type')
  ctx.effect(() => ctx.chatComponent.registerTargetType(sessionTarget), 'component-chat: session target')
  ctx.effect(() => ctx.slots.inject('oa.shell.island.item', () => ctx.slots.register({
    name: 'oa.shell.island.item', id: 'component-chat.sessions', order: 20,
  }, () => null)), 'component-chat: island')
}

export async function revealAndAdd(ctx: Context, state: ChatState): Promise<void> {
  const created = await ctx.canvas.createCard({ userInitiated: true })
  if (created.status !== 'opened') return
  await ctx.canvas.addComponent(created.cardId, { kind: CHAT_KIND, mode: 'state', state }, { userInitiated: true })
  await ctx.canvas.reveal(created.cardId, { userInitiated: true, focus: true })
}
