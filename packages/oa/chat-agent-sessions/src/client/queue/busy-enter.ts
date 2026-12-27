/**
 * What Enter does with a message while a turn runs. DSH's composer knows two ways, into the turn and after it, and keeps which
 * of them plain Enter is; the third one, in place of the turn, is this plugin's.
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { Promotion, WhenBusy } from '@openatelier/agent-contracts/public'
import type { ConversationPreferences } from '../../settings.ts'
import type { EnterKeys } from '../service.ts'

/** The part of the settings of DSH's conversation plugin that says what plain Enter does. */
export interface ComposerPreferences {
  readonly busyEnter: 'queue' | 'steer'
}

/** The preference of this window's user. */
export class BusyEnter {
  /** What the user picked. */
  readonly current: SnapshotStore<WhenBusy>
  /** Whether Enter alone inserts a newline. */
  readonly modEnter = createSnapshotStore(false)

  /**
   * @param composer - the settings of DSH's conversation plugin.
   * @param own - the settings of this one.
   */
  constructor(private readonly composer: ConfigForm<ComposerPreferences>, private readonly own: ConfigForm<ConversationPreferences>) {
    this.current = createSnapshotStore(this.read())
  }

  /** @returns stop following the Host's settings. */
  follow(): () => void {
    const update = (): void => {
      this.current.set(this.read())
      this.modEnter.set(this.own.getSnapshot().value?.modEnter === true)
    }
    const stops = [this.composer.subscribe(update), this.own.subscribe(update)]
    update()
    return () => { for (const stop of stops) stop() }
  }

  private read(): WhenBusy {
    if (this.composer.getSnapshot().value?.busyEnter === 'queue') return 'queue'
    return this.own.getSnapshot().value?.interrupts === true ? 'interrupt' : 'steer'
  }

  /** @param required Whether sending requires Ctrl or Cmd. */
  async requireModifier(required: boolean): Promise<void> { await this.own.set('modEnter', required) }

  /** @param behavior - what Enter is to do from now on. */
  async pick(behavior: WhenBusy): Promise<void> {
    // This one first: while Enter still queues it changes nothing, so no message leaves in a way nobody picked.
    if (behavior !== 'queue') await this.own.set('interrupts', behavior === 'interrupt')
    await this.composer.set('busyEnter', behavior === 'queue' ? 'queue' : 'steer')
  }

  /**
   * Tell what each key does now.
   * @param isAwaiting - whether the turn waits for the user.
   * @returns what plain Enter and the accelerated one do. A message queued behind a request would wait for the answer it may be,
   *   so it takes the place of the turn, as in Paseo.
   */
  keys(isAwaiting: boolean): EnterKeys {
    const picked = this.current.getSnapshot()
    if (this.modEnter.getSnapshot()) {
      const plain = picked === 'queue' && isAwaiting ? 'interrupt' : picked
      return { plain, accelerated: plain, modEnter: true }
    }
    if (picked !== 'queue') return { plain: picked, accelerated: 'queue' }
    return { plain: isAwaiting ? 'interrupt' : 'queue', accelerated: 'interrupt' }
  }

  /**
   * Read what the user asked for with a message from the way DSH's composer sent it.
   * @param mode - DSH's way.
   * @param isAwaiting - whether the turn waits for the user.
   * @returns what the message is to do to the turn.
   */
  meantBy(mode: 'queue' | 'steer', isAwaiting: boolean): WhenBusy {
    const { plain, accelerated } = this.keys(isAwaiting)
    const plainMode = this.current.getSnapshot() === 'queue' ? 'queue' : 'steer'
    return mode === plainMode ? plain : accelerated
  }

  /** @returns what a waiting message that is sent now does to the turn. */
  promotion(): Promotion {
    return this.current.getSnapshot() === 'interrupt' ? 'interrupt' : 'steer'
  }
}
