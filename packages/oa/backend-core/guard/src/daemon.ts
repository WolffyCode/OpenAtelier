import { mkdirSync } from 'node:fs'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { Channel, closed, endpoint, listen, serve } from './channel.ts'
import { failure, GuardError, problem } from './errors.ts'
import { ready, startup } from './launch.ts'
import { Lease } from './lease.ts'
import { alive, identity, waitForExit } from './process.ts'
import { Supervisor } from './supervisor.ts'
import type { Address, Command, Launch, Offer, Opened } from './types.ts'

async function takeOver(config: Launch, previous: Address, lease: Lease, supervisor: Supervisor): Promise<Opened | 'committed' | undefined> {
  const channel = new Channel(previous.path)
  const guard = lease.self
  try {
    const offer = await channel.request<Offer>({
      type: 'open', version: config.version, next: guard, allowUnresponsive: config.allowUnresponsive === true,
    })
    if (offer.state === 'retry') {
      channel.close()
      await waitForExit(previous)
      return
    }
    if (offer.state !== 'transfer') return offer
    try {
      await supervisor.adopt(offer)
      if (alive(previous)) {
        await channel.request({ type: 'commit' })
      } else {
        if (!lease.holds(previous)) throw new GuardError('原看守已退出')
        if (lease.acquire()) throw new GuardError('更新已被接管')
      }
    } catch (error) {
      // If the old guard died sending the acknowledgement, the lease is authoritative.
      if (!lease.holds(guard)) {
        supervisor.detach(offer.workers.map(([name]) => name))
        throw error
      }
    }
    return 'committed'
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
  let takingOver = false
  let awaitingBackend = false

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

  async function reclaim(socket: Socket) {
    if (update !== socket || !transfer) return
    transfer = undefined
    try { await supervisor.reclaim() } finally { update = undefined }
  }

  async function openBackend() {
    try {
      const reply = await supervisor.open()
      awaitingBackend = false
      return reply
    } catch (error) {
      if (!awaitingBackend || error instanceof GuardError && error.code === 'oa:launch.replaced') throw error
      throw new GuardError(`新版没起来，终端里的程序还在跑，再双击一次试试。${failure(error)}`, 'oa:launch.kept')
    }
  }

  async function offer(socket: Socket, request: Extract<Command, { type: 'open' }>): Promise<Offer> {
    if (quitting) return { state: 'retry' }
    if (update || takingOver) throw new GuardError('正在更新，请稍后再试', 'oa:launch.busy')
    if (request.version === config.version) {
      return { guard, state: 'focused', reply: await openBackend() }
    }
    update = socket
    try {
      await supervisor.replace(request.allowUnresponsive === true)
      if (socket.destroyed) throw new GuardError('新看守已断开')
      const handover = await supervisor.prepare()
      if (socket.destroyed) throw new GuardError('新看守已断开')
      transfer = request.next
      return handover
    } catch (error) {
      await supervisor.reclaim()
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
      await reclaim(socket)
    })
    serve<Command>(socket, async (request) => {
      switch (request.type) {
        case 'get': return supervisor.get(request.name)
        case 'settled': return supervisor.settled(request.name)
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
      takingOver = true
      const result = await takeOver(config, owner, lease, supervisor)
      if (!result) {
        takingOver = false
        continue
      }
      if (result !== 'committed') {
        close()
        ready(result)
        return
      }
      // This guard now owns every surviving terminal, independently of backend startup.
      await supervisor.settle()
      awaitingBackend = true
      try {
        ready({ state: 'updated', guard, reply: await openBackend() })
      } catch (error) {
        ready(problem(error))
      } finally { takingOver = false }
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
  ready(problem(error))
  process.exit(1)
})
