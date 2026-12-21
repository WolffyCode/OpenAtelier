/**
 * Runs inside the private daemon, which compiles it. Gives an agent the environment of the connection its Session was
 * created with, and the plugins, MCP servers, instructions and directories the Session brings. The Host hands them over
 * just before they are needed and they stay in this process's memory, so no key is ever written to the daemon's files.
 * `src/supplier-names.ts` holds the same names for the Host.
 */
import { defineRpc } from '@getpaseo/plugin'
import type { PluginServerContext, PluginSessionOpenRequest } from '@getpaseo/plugin/server'
import { z } from 'zod'

type McpServers = PluginSessionOpenRequest['mcpServers']

const supplierMetadataKey = 'oa.supplierId'
const sessionMetadataKey = 'oa.sessionId'
const launchMetadataKey = 'oa.launch'
const supply = defineRpc({
  name: 'supply',
  input: z.object({ supplierId: z.string(), environment: z.record(z.string(), z.string()) }),
  output: z.object({}),
})

const launch = z.object({
  sessionId: z.string(), arguments: z.array(z.string()), instructions: z.string(),
  mcpServers: z.record(z.string(), z.custom<McpServers[string]>()),
})
const prepare = defineRpc({ name: 'prepare', input: launch, output: z.object({}) })
const release = defineRpc({ name: 'release', input: z.object({ sessionId: z.string() }), output: z.object({}) })

/** A launcher that starts the agent's command with more arguments, which the daemon's saved options cannot take back.
 * @param added Arguments that go after those of the daemon.
 * @returns It, or nothing without arguments.
 */
function launcherWith(added: readonly string[]): Pick<PluginSessionOpenRequest, 'wrap'> {
  if (added.length === 0) return {}
  const quoted = added.map(argument => `'${argument.replaceAll("'", String.raw`'\''`)}'`)
  return { wrap: ['/bin/sh', '-c', `exec "$@" ${quoted.join(' ')}`, 'sh'] }
}

export default function contribute(server: PluginServerContext): () => void {
  const environments = new Map<string, Record<string, string>>()
  const launches = new Map<string, z.output<typeof launch>>()
  server.handle(prepare, (given) => {
    launches.set(given.sessionId, given)
    return Promise.resolve({})
  })
  // The Host checks each request that may start an agent, and forgets what it handed over once the request is over, so a
  // start the daemon makes by itself later is refused. Within the request the daemon may open the Session more than once.
  server.handle(release, ({ sessionId }) => {
    launches.delete(sessionId)
    return Promise.resolve({})
  })
  server.handle(supply, ({ supplierId, environment }) => {
    environments.set(supplierId, environment)
    return Promise.resolve({})
  })
  return server.addHook('agent.open.before', ({ request }) => {
    // Reading history starts no agent.
    if (request.purpose === 'history') return Promise.resolve(undefined)
    const supplierId = request.metadata?.[supplierMetadataKey]
    const environment = supplierId === undefined ? {} : environments.get(String(supplierId))
    // Never falls back: the agent would otherwise run on the user's own account.
    if (!environment) return Promise.reject(new Error('This connection has no key'))
    const env = { ...request.env, ...environment }
    if (request.metadata?.[launchMetadataKey] === undefined) return Promise.resolve({ ...request, env })
    const sessionId = String(request.metadata[sessionMetadataKey])
    const brought = launches.get(sessionId)
    // The Session would otherwise go on without what the user gave it, and nobody would know.
    if (!brought) return Promise.reject(new Error('What this Session brings is not known'))
    return Promise.resolve({
      ...request, env, mcpServers: { ...request.mcpServers, ...brought.mcpServers },
      ...(brought.instructions === '' ? {} : { appendSystemPrompt: [...request.appendSystemPrompt ?? [], brought.instructions] }),
      ...launcherWith(brought.arguments),
    })
  })
}
