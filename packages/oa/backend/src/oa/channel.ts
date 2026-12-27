import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, Socket } from 'node:net'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { Kernel, KernelProcess } from '../kernel/contract.ts'
import { shortDirectory } from './leftovers.ts'
import { listen, type Report, socketByteLimit } from './sockets.ts'

const pickupTimeout = 15_000

async function transfer(peer: Socket, kernel: Kernel, record: KernelProcess, signal: AbortSignal, report: Report) {
  const closed = new AbortController()
  const lifetime = AbortSignal.any([signal, closed.signal])
  const close = () => { peer.destroy() }
  const fail = (error: Error) => {
    report(error)
    close()
  }
  peer.once('close', () => { closed.abort() })
  peer.once('error', fail)
  lifetime.addEventListener('abort', close, { once: true })
  let channel: Duplex | undefined
  try {
    const opened = await kernel.openChannel(lifetime)
    channel = opened.channel
    if (lifetime.aborted || opened.process.pid !== record.pid || opened.process.startedAt !== record.startedAt) return
    const source = channel
    source.once('error', fail)
    // A readable may close after EOF while its peer still has buffered output. Let pipe finish those writes.
    source.once('close', () => {
      if (!source.readableEnded || peer.writableFinished) close()
    })
    peer.once('finish', close)
    source.once('finish', () => {
      if (peer.readableEnded && !source.readableEnded) close()
    })
    const done = once(lifetime, 'abort')
    peer.pipe(source).pipe(peer)
    await done
  } finally {
    channel?.destroy()
    peer.destroy()
  }
}

/** One listening socket per CLI process. Closing the service also revokes unclaimed directories. */
export class Channels {
  private readonly pending = new Set<Promise<void>>()
  private readonly stop = new AbortController()

  /** @param run Private run directory.
   * @param kernel Source of dedicated connections.
   * @param report Record channel failures.
   */
  constructor(private readonly run: string, private readonly kernel: Kernel, private readonly report: Report) {}

  /** @param record Identity recorded before a command starts.
   * @returns A private home ready for the official CLI.
   */
  async offer(record: KernelProcess): Promise<string> {
    this.stop.signal.throwIfAborted()
    const home = mkdtempSync(join(this.run, 'c-' + String(process.pid) + '-'))
    const server = createServer({ pauseOnConnect: true, allowHalfOpen: true })
    let temporary: string | undefined
    const cleanup = () => {
      if (server.listening) server.close()
      if (temporary) rmSync(temporary, { recursive: true, force: true })
      rmSync(home, { recursive: true, force: true })
    }
    try {
      let path = join(home, 'cli.sock')
      if (Buffer.byteLength(path) > socketByteLimit) {
        const short = shortDirectory(home)
        mkdirSync(short, { mode: 0o700 })
        temporary = short
        path = join(temporary, 'cli.sock')
      }
      await listen(server, path, this.report)
      this.stop.signal.throwIfAborted()
      writeFileSync(join(home, 'paseo.pid'), JSON.stringify({ ...record, listen: path, ownerEndpoint: 'unix://' + path }),
        { mode: 0o600, flag: 'wx' })
      const lifetime = this.stop.signal
      const pickup = AbortSignal.any([lifetime, AbortSignal.timeout(pickupTimeout)])
      server.maxConnections = 1
      const task = once(server, 'connection', { signal: pickup })
        .then(async ([peer]) => {
          if (!(peer instanceof Socket)) return
          server.close()
          if (lifetime.aborted) {
            peer.destroy()
            return
          }
          await transfer(peer, this.kernel, record, lifetime, this.report)
        })
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.name === 'AbortError')) this.report(error)
        })
        .finally(() => {
          this.pending.delete(task)
          cleanup()
        })
        .catch(this.report)
      this.pending.add(task)
      return home
    } catch (error) {
      cleanup()
      throw error
    }
  }

  /** Resolve once every pending or connected socket has been dropped. */
  async close(): Promise<void> {
    this.stop.abort()
    await Promise.all(this.pending)
  }
}
