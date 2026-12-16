/** Claude's account on one connection, read once and shared by the catalog and the Sessions. */
import { randomUUID } from 'node:crypto'
import type { Login } from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { PaseoClient as Client } from './client.ts'
import { readLogin } from './discovery.ts'
import { Guard, type Resumed } from './leases.ts'

/** What reading the account can find. */
export type AccountLogin = Extract<Login, 'authenticated' | 'required' | 'unknown'>

/** One read on one connection. */
interface Reading {
  readonly generation: number
  readonly login: Promise<AccountLogin>
}

/** A finished read, and which shared read it came from, so a write can tell whether it is still the account's. */
export interface AccountRead {
  readonly login: AccountLogin
  readonly source: Reading
}

/**
 * The account is global to the daemon, so one read serves every directory on the connection. The catalog shows it and
 * a write checks it, so a Session cannot send for an account the catalog shows signed out. A read in progress is
 * joined, never repeated, and a write waits for it instead of passing while the account is being checked.
 */
export class ClaudeAccount {
  private reading: Reading | undefined
  private latest: { readonly generation: number; readonly login: AccountLogin } | undefined
  private readonly listeners = new Set<() => void>()

  /** @param runtime Shared private daemon, whose exit protection covers each read.
   * @param report Host warning for a read that failed on a live connection.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly report: (error: unknown) => void) {}

  /** The next read on this connection asks the command again, as after an explicit refresh. */
  forget(): void {
    this.reading = undefined
  }

  /** A read that a refresh replaced on the same live connection is not used: the waiter joins the newer read instead.
   * A waiter whose connection was lost stops before it can start or replace the shared read.
   * @param guard The reading request.
   * @returns The latest read on this connection, joining one in progress or starting one, to be taken where it is used.
   */
  async read(guard: Guard<Client>): Promise<Resumed<AccountRead>> {
    for (;;) {
      guard.check()
      const reading = this.current(guard.lease)
      const login = await reading.login
      if (this.reading === reading) {
        return guard.resumed({ login, source: reading })
      }
    }
  }

  /** Checked in the same synchronous run as the write it allows: a refresh may have replaced the read since.
   * @param read What the writer read.
   * @returns Whether that read is still the account's.
   */
  isCurrent(read: AccountRead): boolean {
    return this.reading === read.source
  }

  private current(lease: Lease<Client>): Reading {
    if (this.reading?.generation === lease.generation) {
      return this.reading
    }
    const reading = { generation: lease.generation, login: this.ask(lease) }
    this.reading = reading
    void reading.login.then((login) => {
      // A read that outlived its connection describes nothing current, so it is not shown.
      if (this.reading === reading && !lease.lost.aborted) {
        this.latest = { generation: lease.generation, login }
        this.changed()
      }
    })
    return reading
  }

  /** @param listener Called when a read finishes, so views can withdraw or restore actions.
   * @returns Stops the calls.
   */
  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @param generation Connection being described.
   * @returns The latest finished read on that connection, or undefined before one has finished.
   */
  known(generation: number): AccountLogin | undefined {
    return this.latest?.generation === generation ? this.latest.login : undefined
  }

  private async ask(lease: Lease<Client>): Promise<AccountLogin> {
    // The read is shared by every waiter on the connection, so only the connection, not one waiter leaving, ends it.
    const connection = new Guard(lease, lease.lost)
    // The daemon refreshes its global snapshot to build the diagnostic, and may publish nothing when it is unchanged.
    // The probe ends when the daemon answers, not when a reader takes the result.
    const key = `diagnostic:${randomUUID()}`
    this.runtime.recordProbe(key, lease.generation, 'start')
    try {
      return (await connection.run(client => readLogin(client))).take()
    } catch (error) {
      // Unknown never blocks a write. A lost connection explains its own failure.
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
