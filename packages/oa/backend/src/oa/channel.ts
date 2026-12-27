import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { Kernel, KernelProcess } from '../kernel/contract.ts'
import { messages } from './locales.ts'
import { listen, socketByteLimit } from './sockets.ts'

const pickupTimeout = 15_000

async function transfer(peer: Socket, kernel: Kernel, record: KernelProcess, signal: AbortSignal) {
  const closed = new AbortController()
  const lifetime = AbortSignal.any([signal, closed.signal])
  const close = () => { peer.destroy() }
  peer.once('close', () => { closed.abort() })
  peer.once('error', close)
  lifetime.addEventListener('abort', close, { once: true })
  let channel: Duplex | undefined
  try {
    const opened = await kernel.openChannel(lifetime)
    channel = opened.channel
    if (lifetime.aborted || opened.process.pid !== record.pid || opened.process.startedAt !== record.startedAt) return
    channel.once('error', close)
    channel.once('close', close)
    channel.once('end', close)
    peer.once('end', close)
    peer.pipe(channel).pipe(peer)
    await once(lifetime, 'abort')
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
   */
  constructor(private readonly run: string, private readonly kernel: Kernel) {}

  /** @param record Identity recorded before a command starts.
   * @returns A private home ready for the official CLI.
   */
  async offer(record: KernelProcess): Promise<string> {
    this.stop.signal.throwIfAborted()
    const home = mkdtempSync(join(this.run, 'c-'))
    const server = createServer({ pauseOnConnect: true })
    let temporary: string | undefined
    const cleanup = () => {
      if (server.listening) server.close()
      rmSync(home, { recursive: true, force: true })
      if (temporary) rmSync(temporary, { recursive: true, force: true })
    }
    try {
      let path = join(home, 'cli.sock')
      if (Buffer.byteLength(path) > socketByteLimit) {
        temporary = mkdtempSync(join(tmpdir(), 'oa-'))
        path = join(temporary, 'cli.sock')
      }
      await listen(server, path)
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
          await transfer(peer, this.kernel, record, lifetime)
        })
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.name === 'AbortError')) process.emitWarning(messages.transfer)
        })
        .finally(() => {
          this.pending.delete(task)
          cleanup()
        })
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
