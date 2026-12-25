/** Has the conversations nobody can talk in for now say so in their composer's place, and take nothing meanwhile. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import type { CliStep, ComposerRegistry, Hold } from '@openatelier/chat-composer-model'
import type {} from '@openatelier/component-terminal/client/contract'
import type {} from '@openatelier/settings-models/client/setup'
import type { ComposerHost } from '../composer/host.ts'
import type { ComposerWords } from '../composer/locales.ts'
import { Held, type HeldInjected } from './Held.tsx'

/** After the bars of a subagent's conversation and of an archived one, which say more of it. */
const HELD_PRIORITY = 20
/** A sign-in ends in a terminal, which tells nobody: the account is looked at this often after the user went to sign in. */
const LOOK_AGAIN_MS = 5_000
/** Nobody takes longer; whoever does comes back to the window, which has it looked at as well. */
const LOOKING_MS = 600_000
/** How often it is looked whether the settings are closed. */
const UNTIL_CLOSED_MS = 250

function takeStep(ctx: Context, { cli: { id }, step, supplierId, signIn }: CliStep, host: ComposerHost | undefined): void {
  const setup = ctx.get('cliSetup')
  const terminal = ctx.get('terminal')
  if (step === 'add') setup?.add(id)
  else if (step === 'turnOn') setup?.turnOn(id)
  else if (step === 'addProvider') setup?.showProvider(id)
  else if (step === 'fillKey') setup?.showProvider(id, supplierId)
  else if (step !== 'signIn' || signIn === undefined || terminal?.canPrefill(signIn) !== true) setup?.showCli(id)
  else {
    const from = host === undefined ? {} : { from: brandString<ComponentId>(host.instance) }
    terminal.open({ ...from, prefill: signIn }).then(({ status }) => {
      if (status === 'rejected') setup?.showCli(id)
    }, (error: unknown) => { console.error('chat: no terminal to sign in at', error) })
  }
}

/** Has the account looked at again while somebody may be signing in to it. */
class SignInWatch {
  private timer: ReturnType<typeof setInterval> | undefined
  private wentAt = 0

  /**
   * @param holds - what is waited for.
   * @param recheck - has the Host look.
   */
  constructor(private readonly holds: ComposerRegistry['holds'], private readonly recheck: () => void) {
    window.addEventListener('focus', this.look)
  }

  /** Whatever a conversation is held by, a sign-in may have come that lets it go on. */
  readonly look = (): void => {
    if (this.holds.getSnapshot().size > 0) this.recheck()
  }

  /** The user went to sign in. */
  start(): void {
    this.wentAt = Date.now()
    this.timer ??= setInterval(() => {
      if (Date.now() - this.wentAt > LOOKING_MS) this.stop()
      else this.look()
    }, LOOK_AGAIN_MS)
  }

  private stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  dispose(): void {
    this.stop()
    window.removeEventListener('focus', this.look)
  }
}

/**
 * Take over the composers of those conversations for as long as they are held.
 * @param ctx - the plugin's context.
 * @param composers - tells what holds which.
 * @param words - the composer's words.
 * @returns the disposer.
 */
export function followHolds(ctx: Context, { holds }: ComposerRegistry, words: ComposerWords): () => void {
  const { blocks, input } = ctx.conversation
  const blocked = new Map<SessionId, { readonly reason: string }>()
  /** The cards the user set about it from. */
  const workedFrom = new Map<SessionId, ComposerHost>()
  const signIns = new SignInWatch(holds, () => { ctx.agentSessions.recheck() })
  let taken: ReadonlySet<SessionId> = new Set()
  let release = () => {}
  let isOver = false
  const injected: HeldInjected = {
    hooks: { holds },
    take: (step, host) => {
      if (step.step === 'signIn') signIns.start()
      takeStep(ctx, step, host)
    },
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
    signIns.look()
    freed.forEach(giveKeyboardBack)
  }
  const stop = holds.subscribe(update)
  update()
  return () => {
    isOver = true
    stop()
    release()
    signIns.dispose()
  }
}
