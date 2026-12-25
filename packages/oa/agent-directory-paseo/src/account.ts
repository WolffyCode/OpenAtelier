/** An agent's account on one connection, read once and shared by every view of the catalog. */
import { randomUUID } from 'node:crypto'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AccountLogin, PaseoAgent } from './agent.ts'
import type { PaseoClient as Client } from './client.ts'
import { readLogin } from './discovery.ts'
import { Guard, type Moment } from './leases.ts'

/** One read on one connection. */
interface Reading {
  readonly generation: number
  readonly lease: Lease<Client>
  readonly login: Promise<AccountLogin>
}

/**
 * The account is global to the daemon, so one read serves every directory on the connection. A read in progress is
 * joined, never repeated. It is only shown: an agent without a sign-in may still run, as on a key of a project's
 * settings, so nothing is held back for it.
 *
 * A request takes a read's answer only in the synchronous run that checks the read is still the account's (`login`): one
 * a refresh replaced while it was awaited is not used, the request joins the current read instead. What goes out shows
 * the latest finished read as it is when it goes out (`shown`, which needs a `Moment`).
 */
export class PaseoAccount {
  private reading: Reading | undefined
  private latest: { readonly of: Reading; readonly login: AccountLogin } | undefined
  private readonly listeners = new Set<() => void>()

  /** @param runtime Shared private daemon, whose exit protection covers each read.
   * @param agent The agent whose account it is.
   * @param report Host warning for a read that failed on a live connection.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly agent: PaseoAgent,
    private readonly report: (error: unknown) => void,
  ) {}

  /** The next read on this connection asks the command again, as after an explicit refresh. A request that is no
   * longer live, such as a view that resumed after its connection was replaced, cannot make the newer connection read
   * again.
   * @param guard The request asking.
   */
  forget(guard: Guard<Client>): void {
    guard.check()
    if (this.reading?.generation === guard.lease.generation) {
      this.reading = undefined
    }
  }

  /** Asks the command again once it has answered, as somebody may have signed in or out in a terminal since. Until it answers
   * the last answer stands.
   */
  recheck(): void {
    const { reading, latest } = this
    if (reading === undefined || latest?.of !== reading || reading.lease.lost.aborted) {
      return
    }
    this.reading = undefined
    this.current(reading.lease)
  }

  /** A waiter whose connection was lost stops before it can start or replace the shared read.
   * @param guard The reading request.
   * @returns The current read's answer, for a check to show.
   */
  async login(guard: Guard<Client>): Promise<AccountLogin> {
    for (;;) {
      guard.check()
      const reading = this.current(guard.lease)
      const login = await reading.login
      if (this.reading === reading) {
        return login
      }
    }
  }

  /** @param moment Where something is handed out.
   * @returns The latest finished read on the moment's connection, or undefined before one has finished.
   */
  shown(moment: Moment): AccountLogin | undefined {
    return this.known(moment.generation)
  }

  /** For tests and diagnostics only: a decision or a projection uses the methods above (tests/guard-rule.spec.ts).
   * @param generation Connection being described.
   * @returns The latest finished read on that connection, or undefined before one has finished.
   */
  known(generation: number): AccountLogin | undefined {
    return this.latest?.of.generation === generation ? this.latest.login : undefined
  }

  /** @param listener Called when a read finishes, so views can show it.
   * @returns Stops the calls.
   */
  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private current(lease: Lease<Client>): Reading {
    if (this.reading?.generation === lease.generation) {
      return this.reading
    }
    const reading: Reading = { generation: lease.generation, lease, login: this.ask(lease) }
    this.reading = reading
    void reading.login.then((login) => {
      // A read that outlived its connection describes nothing current, so it is not shown.
      if (this.reading === reading && !lease.lost.aborted) {
        this.latest = { of: reading, login }
        this.changed()
      }
    })
    return reading
  }

  private async ask(lease: Lease<Client>): Promise<AccountLogin> {
    // The read is shared by every waiter on the connection, so only the connection, not one waiter leaving, ends it.
    const connection = new Guard(lease, lease.lost)
    // The daemon refreshes its global snapshot to build the diagnostic, and may publish nothing when it is unchanged.
    // The probe ends when the daemon answers, not when a reader takes the result.
    const key = `diagnostic:${randomUUID()}`
    this.runtime.recordProbe(key, lease.generation, 'start')
    try {
      return (await connection.run(client => readLogin(client, this.agent))).take()
    } catch (error) {
      // A lost connection explains its own failure.
      if (!lease.lost.aborted) {
        this.report(error)
      }
      return 'unknown'
    } finally {
      this.runtime.recordProbe(key, lease.generation, 'finish')
    }
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}
