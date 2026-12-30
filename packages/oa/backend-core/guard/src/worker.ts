import { pathToFileURL } from 'node:url'
import { listen } from './channel.ts'
import { launchMode, monotonicMs } from './clock.ts'
import { GuardError, problem } from './errors.ts'
import { ready, startup } from './launch.ts'
import { Ownership } from './ownership.ts'
import { descendants, identity, signal, stopMs } from './process.ts'
import type { Boot, Worker } from './types.ts'

const startupMs = 60_000
const ownerCodes = new Set(['oa:error.conflict', 'oa:error.unavailable', 'oa:runtime.occupied'])

async function run() {
  const { path, program, goneAt, ownsDescendants, ...context } = await startup<Boot>()
  const self = identity(process.pid)
  const owner = new Ownership(finish)
  const server = await listen(path, socket => owner.accept(socket))
  let worker: Worker | undefined
  function finish() {
    if (!server.listening) return
    server.close()
    setTimeout(() => {
      if (ownsDescendants) for (const row of descendants(self)) signal(row, 'SIGKILL')
      process.exit(1)
    }, stopMs)
    // A failed or still pending start may already have spawned children.
    void Promise.resolve().then(() => worker?.stop()).then(
      () => process.exit(process.exitCode ?? 0),
      () => process.exit(1),
    )
  }
  async function start() {
    const module: Worker = await import(pathToFileURL(program).href)
    worker = module
    try {
      await worker.start({
        ...context, self, requestStop: finish,
        mode: () => launchMode(goneAt, monotonicMs()),
        onOpen(handler) { owner.onOpen = handler },
        onReplace(handler) { owner.onReplace = handler },
      })
    } catch (error) {
      // These describe the data root to its owner. Other startup exceptions can contain credentials.
      const code = (error as NodeJS.ErrnoException)?.code
      if (code && ownerCodes.has(code) && error instanceof Error &&
          error.message.startsWith(context.root + ' ')) throw new GuardError(error.message)
      throw error
    }
  }
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new GuardError('启动超过 60 秒')), startupMs)
  owner.started = Promise.race([start(), timeout.promise]).finally(() => clearTimeout(timer))
  // The claim may arrive after import fails. Keep the failure for the claimant.
  void owner.started.catch(() => { process.exitCode = 1 })
  ready({ ...self, path })
}

void run().catch((error) => {
  ready(problem(error))
  process.exit(1)
})
