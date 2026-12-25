/** Has the conversations nobody can talk in for now say so in their composer's place, and take nothing meanwhile. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerRegistry, Hold } from '@openatelier/chat-composer-model'
import type {} from '@openatelier/settings-models/client/setup'
import type { ComposerHost } from '../composer/host.ts'
import type { ComposerWords } from '../composer/locales.ts'
import { Held, type HeldInjected } from './Held.tsx'
import type { CliSteps } from './sign-in.ts'

/** After the bars of a subagent's conversation and of an archived one, which say more of it. */
const HELD_PRIORITY = 20
/** How often it is looked whether the settings are closed. */
const UNTIL_CLOSED_MS = 250

/**
 * Take over the composers of those conversations for as long as they are held.
 * @param ctx - the plugin's context.
 * @param composers - tells what holds which.
 * @param steps - the ways to what is missing.
 * @param words - the composer's words.
 * @returns the disposer.
 */
export function followHolds(ctx: Context, { holds }: ComposerRegistry, steps: CliSteps, words: ComposerWords): () => void {
  const { blocks, input } = ctx.conversation
  const blocked = new Map<SessionId, { readonly reason: string }>()
  /** The cards the user set about it from. */
  const workedFrom = new Map<SessionId, ComposerHost>()
  let taken: ReadonlySet<SessionId> = new Set()
  let release = () => {}
  let isOver = false
  const injected: HeldInjected = {
    hooks: { holds },
    take: (step, host) => { steps.take(step, host?.instance) },
    addProvider: (cliId) => { ctx.get('cliSetup')?.showProvider(cliId) },
    showAll: () => { ctx.get('cliSetup')?.showAdd() },
    noteAction: (host) => { workedFrom.set(host.binding.sessionId, host) },
  }
  /** Whatever else sends to a conversation that started is told as well; a blank one has nobody it would go to. */
  const block = (id: SessionId, hold: Hold | undefined) => {
    const mine = blocked.get(id)
    if (hold === undefined || 'steps' in hold) {
      blocked.delete(id)
      if (mine !== undefined && blocks.storeFor(id).getSnapshot() === mine) blocks.set(id, undefined)
      return
    }
    if (mine !== undefined) return
    const reason = { reason: words('held.blocked'), acceptsText: true as const }
    blocked.set(id, reason)
    blocks.set(id, reason)
  }
  /** Who put it right from a card goes on writing in it, unless they are at work somewhere else by then. */
  const giveKeyboardBack = (id: SessionId) => {
    const host = workedFrom.get(id)
    workedFrom.delete(id)
    if (host === undefined) return
    const give = () => {
      if (isOver || holds.getSnapshot().has(id)) return
      // It was put right in the settings, which are still open.
      if (document.querySelector('[role=dialog]') !== null) {
        setTimeout(give, UNTIL_CLOSED_MS)
        return
      }
      const { activeElement, body } = document
      if (activeElement === null || activeElement === body) input.for(host.binding.ctx).focus(host.instance)
    }
    // The composer is drawn again by then.
    requestAnimationFrame(give)
  }
  const update = () => {
    const held = holds.getSnapshot()
    for (const id of new Set([...taken, ...held.keys()])) block(id, held.get(id))
    const isSame = held.size === taken.size && [...held.keys()].every(id => taken.has(id))
    if (isSame) return
    const freed = [...taken].filter(id => !held.has(id))
    const ids = taken = new Set(held.keys())
    const previous = release
    // The election of a conversation's composer reads its own props only, so what is held is fixed per registration.
    release = ids.size === 0 ? () => {} : ctx.slots.register({
      name: 'conversation.composer', priority: HELD_PRIORITY, inject: () => injected,
      select: ({ sessionId }) => sessionId !== undefined && ids.has(sessionId) ? {} : null,
    }, Held)
    previous()
    // What is told may be from long ago.
    steps.look()
    freed.forEach(giveKeyboardBack)
  }
  const stop = holds.subscribe(update)
  update()
  return () => {
    isOver = true
    stop()
    release()
  }
}
