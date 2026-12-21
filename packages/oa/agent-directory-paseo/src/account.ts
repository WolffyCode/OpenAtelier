/** An agent's account on one connection, read once and shared by the catalog and the Sessions. */
import { randomUUID } from 'node:crypto'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AccountLogin, PaseoAgent } from './agent.ts'
import type { PaseoClient as Client } from './client.ts'
import { readLogin } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { Guard, type Moment } from './leases.ts'

/** @param guard The writing request.
 * @param call Starts the write on the client.
 * @returns The write, for its writer to await.
 */
function handedOver<T>(guard: Guard<Client>, call: (client: Client) => Promise<T>): { readonly sent: Promise<T> } {
  const sent = guard.write(call)
  // Awaited by the writer. Marking it handled keeps an early rejection from being reported before that.
  sent.catch(() => {})
  return { sent }
}

/** One read on one connection. */
interface Reading {
  readonly generation: number
  readonly login: Promise<AccountLogin>
}

/**
 * The account is global to the daemon, so one read serves every directory on the connection. The catalog shows it and
 * a write checks it, so a Session cannot send for an account the catalog shows signed out. A read in progress is
 * joined, never repeated, and a write waits for it instead of passing while the account is being checked.
 *
 * Every conclusion about the account comes from here, in one of two ways. A request interprets a read only in the
 * synchronous run that checks the read is still the account's (`login`, `confirm`, `permit`): a read a refresh
 * replaced while it was awaited is never interpreted, the request joins the current read instead. What goes out shows
 * the latest finished read as it is when it goes out (`shown`, which needs a `Moment`).
 */
export class PaseoAccount {
  private reading: Reading | undefined
  private latest: { readonly generation: number; readonly login: AccountLogin } | undefined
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

  /** @param guard The reading request.
   * @returns The current read's answer, for a check to show.
   */
  login(guard: Guard<Client>): Promise<AccountLogin> {
    return this.interpret(guard, login => login)
  }

  /** For a step before a request's writes: fails while the account is signed out.
   * @param guard The request.
   */
  confirm(guard: Guard<Client>): Promise<void> {
    return this.interpret(guard, (login, reading) => { this.allow(login, reading) })
  }

  /** The only way a write reaches the daemon: it goes out in the same synchronous run as the checks that the request
   * may go on and that the account's current read does not find it signed out.
   * @param guard The writing request.
   * @param call Starts the write on the client.
   * @returns The write, already sent.
   */
  permit<T>(guard: Guard<Client>, call: (client: Client) => Promise<T>): Promise<{ readonly sent: Promise<T> }> {
    return this.interpret(guard, (login, reading) => {
      this.allow(login, reading)
      return handedOver(guard, call)
    })
  }

  /** For a write that no account state stands in the way of: one of a Session on another connection, or one that has the
   * agent do nothing.
   * @param guard The writing request.
   * @param call Starts the write on the client.
   * @returns The write, already sent.
   */
  bypass<T>(guard: Guard<Client>, call: (client: Client) => Promise<T>): { readonly sent: Promise<T> } {
    return handedOver(guard, call)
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
    return this.latest?.generation === generation ? this.latest.login : undefined
  }

  /** @param listener Called when a read finishes, so views can withdraw or restore actions.
   * @returns Stops the calls.
   */
  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** A waiter whose connection was lost stops before it can start or replace the shared read.
   * @param guard The reading request.
   * @param use Interprets the answer, in the synchronous run that found the request live and its read current.
   * @returns What `use` returns.
   */
  private async interpret<T>(guard: Guard<Client>, use: (login: AccountLogin, reading: Reading) => T): Promise<T> {
    for (;;) {
      guard.check()
      const reading = this.current(guard.lease)
      const login = await reading.login
      // The request is checked again by whatever it does next: the loop's check, the permit's write, a guarded read
      // or handing a frame out.
      if (this.reading === reading) {
        return use(login, reading)
      }
    }
  }

  /** @param login A current read's answer.
   * @param reading The read.
   * @throws A sign-out, which only stands while that read is the account's: a request that sees it replaced before
   * the failure leaves runs again (leases.ts gate).
   */
  private allow(login: AccountLogin, reading: Reading): void {
    if (login === 'required') {
      throw new ProviderFailure('login-required', 'The agent is signed out', { isOutdated: () => this.reading !== reading })
    }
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
