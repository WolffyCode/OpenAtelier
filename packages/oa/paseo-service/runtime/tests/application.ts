/** A disposable application process for abrupt IPC loss. */
import { randomUUID } from 'node:crypto'
import { createPaseoRuntime, lockBackend, type PaseoRuntimeOptions } from '../src/index.ts'

process.once('message', async (options: PaseoRuntimeOptions) => {
  const release = await lockBackend(options.dataRoot)
  const service = createPaseoRuntime(options)
  process.once('disconnect', () => { void service.close().finally(release) })
  try {
    const { client, serverId, workspaceId } = await service.connect()
    const agent = await client.createAgent({
      provider: 'sample', model: 'test', cwd: options.workspacePath, workspaceId, agentId: randomUUID(),
      initialPrompt: 'fixture', idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
    })
    process.once('message', async () => {
      try {
        await service.close().finally(release)
        process.exit(0)
      } catch (error) {
        process.exit(error instanceof Error && error.message === 'oa:runtime.shutdown' ? 2 : 1)
      }
    })
    process.send?.({ serverId, workspaceId, agentId: agent.id })
  } catch {
    await service.close().finally(release)
    process.exit(1)
  }
})
