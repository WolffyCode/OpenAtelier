import { pathToFileURL } from 'node:url'
import { listen } from './channel.ts'
import { failure, GuardError } from './errors.ts'
import { ready, startup } from './launch.ts'
import { Ownership } from './ownership.ts'
import { identity, stopMs } from './process.ts'
import type { Boot, Worker } from './types.ts'

const startupMs = 60_000

async function run() {
  const { path, program, ...context } = await startup<Boot>()
  const owner = new Ownership(finish)
  const server = await listen(path, socket => owner.accept(socket))
  let worker: Worker | undefined
  function finish() {
    if (!server.listening) return
    server.close()
    setTimeout(() => process.exit(1), stopMs)
    // A failed or still pending start may already have spawned children.
    void Promise.resolve().then(() => worker?.stop()).then(
      () => process.exit(process.exitCode ?? 0),
      () => process.exit(1),
    )
  }
  async function start() {
    const module: Worker = await import(pathToFileURL(program).href)
    worker = module
    await worker.start({
      ...context,
      onOpen(handler) { owner.onOpen = handler },
      onUpdate(handler) { owner.onUpdate = handler },
    })
  }
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new GuardError('启动超过 60 秒')), startupMs)
  owner.started = Promise.race([start(), timeout.promise]).finally(() => clearTimeout(timer))
  // The claim may arrive after import fails. Keep the failure for the claimant.
  void owner.started.catch(() => { process.exitCode = 1 })
  ready({ ...identity(process.pid), path })
}

void run().catch((error) => {
  ready({ error: failure(error) })
  process.exit(1)
})
