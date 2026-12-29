import { pathToFileURL } from 'node:url'
import { failure, listen, ready, startup } from './channel.ts'
import { Ownership } from './ownership.ts'
import { identity } from './process.ts'
import type { Boot, Worker } from './types.ts'

async function run() {
  const { path, program, ...context } = await startup<Boot>()
  const worker: Worker = await import(pathToFileURL(program).href)
  const owner = new Ownership(() => void finish())
  const server = await listen(path, socket => owner.accept(socket))
  const started = worker.start({ ...context, onOpen(handler) { owner.onOpen = handler } })
  async function finish() {
    if (!server.listening) return
    server.close()
    await started
    await worker.stop()
    process.exit(process.exitCode ?? 0)
  }
  await started
  ready({ ...identity(process.pid), path })
}

void run().catch((error) => {
  ready({ error: failure(error) })
  process.exit(1)
})
