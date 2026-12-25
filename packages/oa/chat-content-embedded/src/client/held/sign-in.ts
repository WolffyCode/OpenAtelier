/** The ways to get a CLI going, and noticing that somebody signed in. @module */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import type { CliStep, ComposerRegistry } from '@openatelier/chat-composer-model'
import type {} from '@openatelier/component-terminal/client/contract'
import type {} from '@openatelier/settings-models/client/setup'

/** A sign-in ends in a terminal, which tells nobody: the account is looked at this often after the user went to sign in. */
const LOOK_AGAIN_MS = 5_000
/** Nobody takes longer; whoever does comes back to the window, which has it looked at as well. */
const LOOKING_MS = 600_000

/** Takes the user to what is missing, and has the account looked at again while they may be signing in. */
export class CliSteps {
  private timer: ReturnType<typeof setInterval> | undefined
  private wentAt = 0
  /** Where the user went to sign in last. */
  private signingIn: CliStep | undefined

  /**
   * @param ctx - the plugin's context.
   * @param holds - what keeps conversations from being talked in.
   */
  constructor(private readonly ctx: Context, private readonly holds: ComposerRegistry['holds']) {
    window.addEventListener('focus', this.look)
  }

  /**
   * Do the step that gets a CLI going.
   * @param step - the step.
   * @param instance - the card it is done from.
   */
  take(step: CliStep, instance: string | undefined): void {
    const { cli: { id }, supplierId, signIn } = step
    const setup = this.ctx.get('cliSetup')
    const terminal = this.ctx.get('terminal')
    if (step.step === 'signIn') this.watch(step)
    if (step.step === 'add') setup?.add(id)
    else if (step.step === 'turnOn') setup?.turnOn(id)
    else if (step.step === 'addProvider') setup?.showProvider(id)
    else if (step.step === 'fillKey') setup?.showProvider(id, supplierId)
    else if (step.step !== 'signIn' || signIn === undefined || terminal?.canPrefill(signIn) !== true) setup?.showCli(id)
    else {
      const from = instance === undefined ? {} : { from: brandString<ComponentId>(instance) }
      terminal.open({ ...from, prefill: signIn }).then(({ status }) => {
        if (status === 'rejected') setup?.showCli(id)
      }, (error: unknown) => { console.error('chat: no terminal to sign in at', error) })
    }
  }

  /** Whatever waits for a sign-in, one may have come that lets it go on. */
  readonly look = (): void => {
    if (this.isAwaited()) this.ctx.agentSessions.recheck()
  }

  private isAwaited(): boolean {
    const { known, moves } = this.ctx.agentSessions
    if (this.holds.getSnapshot().size > 0) return true
    if ([...moves.getSnapshot().values()].some(({ isSignedOut }) => isSignedOut === true)) return true
    const { cli, supplierId } = this.signingIn ?? {}
    const suppliers = known.getSnapshot().find(({ id }) => id === cli?.id)?.suppliers
    return suppliers?.some(({ id, problem }) => id === supplierId && problem === 'signed-out') === true
  }

  private watch(step: CliStep): void {
    this.signingIn = step
    this.wentAt = Date.now()
    this.timer ??= setInterval(() => {
      if (Date.now() - this.wentAt > LOOKING_MS) this.stop()
      else this.look()
    }, LOOK_AGAIN_MS)
  }

  private stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.signingIn = undefined
  }

  dispose(): void {
    this.stop()
    window.removeEventListener('focus', this.look)
  }
}
