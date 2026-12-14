import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { DesktopHostChannel, DesktopHostChild } from '../src/host-process.ts'

const report = z.object({
  type: z.literal('smoke-network'), pid: z.number().int().positive(), phase: z.string(), attempts: z.number().optional(),
  account: z.string().optional(), telemetry: z.string().optional(), home: z.string().optional(), documents: z.string().optional(),
  channel: z.string().optional(), events: z.array(z.string()).optional(),
})

/** Bind the network audit to one spawned Host and its isolated data root. */
export class SmokeChannel implements DesktopHostChannel {
  private child?: DesktopHostChild
  private ready = false
  private readonly result = Promise.withResolvers<void>()
  private failure?: Error

  constructor(private readonly home: string, private readonly environment: NodeJS.ProcessEnv) {}

  /** Receive the preload's messages on this child's private channel.
   * @param child - Host launched for this smoke run.
   * @returns A receiver which ignores unrelated Host messages.
   */
  attach(child: DesktopHostChild): (message: unknown) => boolean {
    this.child = child
    return (message) => {
      if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'smoke-network') return false
      const parsed = report.safeParse(message)
      const data = parsed.data
      if (data && data.pid === child.pid) {
        if (data.phase === 'ready' && !this.ready && data.telemetry === '1' && data.account === 'off'
          && data.home === this.environment.DSH_HOME && data.documents === this.environment.OA_DOCUMENTS_DIRECTORY
          && data.channel === this.environment.OA_CHANNEL) {
          this.ready = true
          return true
        }
        if (this.ready && data.phase === 'checked' && data.attempts === 0 && data.events?.length === 6) {
          this.result.resolve()
          return true
        }
        if (data.phase === 'exit' && data.attempts === 0) return true
      }
      this.failure = new Error(`desktop runtime: invalid network report ${JSON.stringify(message)}`)
      this.result.resolve()
      return true
    }
  }

  /** Run the probes after the Host installs its HTTP dispatcher.
   * @param url - Loopback URL actually bound by the Host.
   */
  async check(url: string): Promise<void> {
    if (this.failure) throw this.failure
    if (!this.child?.connected || !this.ready) throw new Error('desktop runtime: missing network preload')
    const timeout = setTimeout(() => { this.result.reject(new Error('desktop runtime: network self-check timed out')) }, 10_000)
    try {
      this.child.send({ type: 'smoke-check', url })
      await this.result.promise
      this.assertClean()
    } finally { clearTimeout(timeout) }
  }

  /** Verify the complete record, including attempts after IPC disconnected. */
  finish(): void {
    this.assertClean()
    const pid = this.child?.pid
    if (!pid) throw new Error('desktop runtime: missing Host PID')
    const rows = readFileSync(join(this.home, `network-${String(pid)}.jsonl`), 'utf8').trim().split('\n')
      .map(row => report.parse(JSON.parse(row)))
    if (rows.map(row => row.phase).join(',') !== 'ready,checked,exit' || rows.some(row => row.pid !== pid) || rows.at(-1)?.attempts !== 0) {
      throw new Error(`desktop runtime: incomplete or nonzero network audit ${JSON.stringify(rows)}`)
    }
    console.log(`desktop runtime: Host ${String(pid)} passed HTTP, proxy, DNS, TLS and loopback probes with zero outbound attempts`)
  }

  private assertClean(): void {
    if (this.failure) throw this.failure
  }
}
