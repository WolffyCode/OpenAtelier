import { mkdirSync } from 'node:fs'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { Channel, closed, endpoint, listen, serve } from './channel.ts'
import { failure, GuardError } from './errors.ts'
import { ready, startup } from './launch.ts'
import { Lease } from './lease.ts'
import { alive, identity, waitForExit } from './process.ts'
import { Supervisor } from './supervisor.ts'
import type { Address, Command, Launch, Offer, Opened } from './types.ts'

async function takeOver(config: Launch, previous: Address, lease: Lease, supervisor: Supervisor): Promise<Opened | undefined> {
  const channel = new Channel(previous.path)
  const guard = lease.self
  try {
    const offer = await channel.request<Offer>({ type: 'open', version: config.version, versions: config.versions, next: guard })
    if (offer.state === 'retry') {
      channel.close()
      await waitForExit(previous)
      return
    }
    if (offer.state !== 'transfer') return offer
    let reply: unknown
    try {
      await supervisor.adopt(offer.workers)
      // Asked before the old guard lets go, so a backend that cannot answer still rolls back.
      reply = await supervisor.open()
      if (!alive(previous)) {
        if (!lease.holds(previous)) throw new GuardError('原看守已退出')
        if (lease.acquire()) throw new GuardError('更新已被接管')
      } else {
        await channel.request({ type: 'commit' })
      }
    } catch (error) {
      supervisor.detach(offer.workers.map(([name]) => name))
      throw error
    }
    await supervisor.settle()
    return { state: 'updated', guard, reply }
  } finally {
    channel.close()
  }
}

async function run(config: Launch) {
  const { root } = config
  mkdirSync(join(root, 'run', 'guard'), { recursive: true, mode: 0o700 })
  const guard = { ...identity(process.pid), path: endpoint(root) }
  const lease = new Lease(root, guard)
  const supervisor = new Supervisor(config, guard.path)
  const peers = new Set<Socket>()
  const server = await listen(guard.path, accept)
  let quitting: Promise<void> | undefined
  let update: Socket | undefined
  let transfer: Address | undefined

  function close(except?: Socket) {
    if (server.listening) server.close()
    for (const socket of peers) if (socket !== except) socket.end()
  }

  function quit() {
    quitting ??= supervisor.quit().finally(() => {
      lease.release(guard)
      close()
    })
    return quitting
  }

  async function rollback(socket: Socket) {
    if (update !== socket || !transfer) return
    transfer = undefined
    try { await supervisor.rollback() } finally { update = undefined }
  }

  async function offer(socket: Socket, request: Extract<Command, { type: 'open' }>): Promise<Offer> {
    if (quitting) return { state: 'retry' }
    if (update) throw new GuardError('正在更新')
    if (request.version === config.version) {
      return { guard, state: 'focused', reply: await supervisor.open() }
    }
    update = socket
    try {
      const decision = await supervisor.update(request.versions)
      if (!decision || socket.destroyed) return { guard, state: 'cancelled' }
      const workers = await supervisor.prepare(decision)
      if (socket.destroyed) {
        await supervisor.rollback()
        return { guard, state: 'cancelled' }
      }
      transfer = request.next
      return { state: 'transfer', workers }
    } catch (error) {
      await supervisor.rollback()
      throw error
    } finally {
      if (!transfer) update = undefined
    }
  }

  function commit(socket: Socket) {
    if (socket !== update || !transfer || quitting) throw new GuardError('没有交接')
    lease.transfer(transfer)
    supervisor.retire()
    transfer = undefined
    close(socket)
    setImmediate(() => socket.end())
  }

  function accept(socket: Socket) {
    peers.add(socket)
    void closed(socket).then(async () => {
      peers.delete(socket)
      await rollback(socket)
    })
    serve<Command>(socket, async (request) => {
      switch (request.type) {
        case 'get': return supervisor.get(request.name)
        case 'start': return supervisor.start(request.name, request.spec)
        case 'stop': return supervisor.stopNamed(request.name)
        case 'quit': void quit(); return
        case 'open': return offer(socket, request)
        case 'commit': return commit(socket)
      }
    })
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, quit)
  try {
    while (!quitting) {
      const owner = lease.acquire()
      if (!owner) {
        await supervisor.start('backend', config.backend)
        ready({ guard, state: 'started', reply: await supervisor.open() })
        return
      }
      const result = await takeOver(config, owner, lease, supervisor)
      if (!result) continue
      if (result.state !== 'updated') close()
      ready(result)
      return
    }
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
