/** A disposable application process for abrupt IPC loss. */
import { randomUUID } from 'node:crypto'
import { createPaseoRuntime, type PaseoRuntimeOptions } from '../src/index.ts'

process.once('message', async (options: PaseoRuntimeOptions) => {
  const service = createPaseoRuntime(options)
  process.once('disconnect', () => { void service.close() })
  try {
    const { client, serverId, workspaceId } = await service.connect()
    const agent = await client.createAgent({
      provider: 'sample', model: 'test', cwd: options.workspacePath, workspaceId, agentId: randomUUID(),
      initialPrompt: 'fixture', idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
    })
    process.send?.({ serverId, workspaceId, agentId: agent.id })
  } catch {
    await service.close()
    process.exit(1)
  }
})
