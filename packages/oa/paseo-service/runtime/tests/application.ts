/** A disposable application process for abrupt IPC loss. */
import { randomUUID } from 'node:crypto'
import { createPaseoRuntime, lockBackend } from '../src/index.ts'
import { localHost, type FixtureSettings } from './host.ts'

process.once('message', async (options: FixtureSettings) => {
  const release = await lockBackend(options.dataRoot)
  const { environment, providers, dataRoot, workspacePath } = options
  const service = createPaseoRuntime({ dataRoot, workspacePath, host: localHost(dataRoot),
    launch: async () => ({ environment, agents: { providers } }),
  })
  process.once('disconnect', () => { void service.close().finally(release) })
  try {
    const { client, serverId, workspace } = await service.connect()
    const { id: workspaceId } = await workspace()
    const agent = await client.createAgent({
      provider: 'sample', model: 'test', cwd: options.workspacePath, workspaceId, agentId: randomUUID(),
      initialPrompt: 'fixture', idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
    })
    process.once('message', async () => {
      await service.close().finally(release)
      process.exit(0)
    })
    process.send?.({ serverId, workspaceId, agentId: agent.id })
  } catch {
    await service.close().finally(release)
    process.exit(1)
  }
})
