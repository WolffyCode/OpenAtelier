import { mkdirSync } from 'node:fs'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { Channel, closed, endpoint, failure, listen, ready, serve, startup } from './channel.ts'
import { Lease } from './lease.ts'
import { identity } from './process.ts'
import { Supervisor } from './supervisor.ts'
import type { Address, Command, Launch, Offer, Opened } from './types.ts'

async function takeOver(config: Launch, previous: Address, guard: Address, supervisor: Supervisor): Promise<Opened> {
  const channel = new Channel(previous.path)
  try {
    const offer = await channel.request<Offer>({ type: 'open', version: config.version, versions: config.versions, next: guard })
    if (offer.state !== 'transfer') return offer
    try {
      await supervisor.adopt(offer.workers)
      await channel.request({ type: 'commit' })
    } catch (error) {
      supervisor.detach(offer.workers.map(([name]) => name))
      throw error
    }
    await supervisor.settle()
    return { state: 'updated', guard }
  } finally {
    channel.close()
  }
}

async function run(config: Launch) {
  const { root } = config
  mkdirSync(join(root, 'run', 'guard'), { recursive: true, mode: 0o700 })
  mkdirSync(join(root, 'logs'), { recursive: true, mode: 0o700 })
  const guard = { ...identity(process.pid), path: endpoint(root) }
  const lease = new Lease(root, guard)
  const supervisor = new Supervisor(config, guard.path)
  const server = await listen(guard.path, accept)
  let quitting: Promise<void> | undefined
  let transfer: { socket: Socket; next: Address } | undefined

  function quit() {
    quitting ??= supervisor.quit().finally(() => {
      lease.release(guard)
      server.close()
    })
    return quitting
  }

  async function offer(socket: Socket, request: Extract<Command, { type: 'open' }>): Promise<Offer> {
    if (request.version === config.version) {
      await supervisor.open({ type: 'focus' })
      return { guard, state: 'focused' }
    }
    const decision = await supervisor.open({ type: 'update', versions: request.versions })
    if (!decision || socket.destroyed) return { guard, state: 'cancelled' }
    const workers = await supervisor.prepare(decision).catch(async (error) => {
      await supervisor.rollback()
      throw error
    })
    if (socket.destroyed) {
      await supervisor.rollback()
      return { guard, state: 'cancelled' }
    }
    transfer = { socket, next: request.next }
    return { state: 'transfer', workers }
  }

  function accept(socket: Socket) {
    void closed(socket).then(async () => {
      if (transfer?.socket !== socket) return
      transfer = undefined
      await supervisor.rollback()
    })
    serve<Command>(socket, async (request) => {
      switch (request.type) {
        case 'get': return supervisor.get(request.name)
        case 'start': return supervisor.start(request.name, request.spec)
        case 'stop': return supervisor.stop(request.name)
        case 'quit': void quit(); return
        case 'open': return offer(socket, request)
        case 'commit': {
          if (transfer?.socket !== socket || quitting) throw new Error('没有交接')
          lease.transfer(transfer.next)
          transfer = undefined
          server.close(() => process.exit(0))
          return
        }
      }
    })
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, quit)
  try {
    const owner = lease.acquire()
    if (!owner) {
      await supervisor.start('backend', config.backend)
      ready({ guard, state: 'started' })
      return
    }
    const result = await takeOver(config, owner, guard, supervisor)
    if (result.state !== 'updated') server.close()
    ready(result)
  } catch (error) {
    await quit()
    throw error
  } finally {
    lease.discard()
  }
}

void startup<Launch>().then(run).catch((error) => {
  ready({ error: failure(error) })
  process.exit(1)
})
