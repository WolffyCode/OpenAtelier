/**
 * Runs inside the private daemon, which compiles it. Gives an agent the environment of the connection its Session was
 * created with, and the plugins, MCP servers, instructions and directories the Session brings. The Host hands them over
 * just before they are needed and they stay in this process's memory, so no key is ever written to the daemon's files.
 * `src/supplier-names.ts` holds the same names for the Host.
 */
import { defineRpc, defineSubscription } from '@getpaseo/plugin'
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

const request = { sessionId: z.string(), requestId: z.string() }
const launch = z.object({
  ...request, holdId: z.string(), forMs: z.number().int().positive(),
  arguments: z.array(z.string()), instructions: z.string(), mcpServers: z.record(z.string(), z.custom<McpServers[string]>()),
})
const prepare = defineRpc({ name: 'prepare', input: launch, output: z.object({}) })
const release = defineRpc({ name: 'release', input: z.object(request), output: z.object({}) })
const renew = defineRpc({ name: 'renew', input: z.object({ ...request, forMs: z.number().int().positive() }), output: z.object({}) })
const hold = defineSubscription({ name: 'hold', input: z.object({ holdId: z.string() }), event: z.object({}) })

/** What one request of the Host handed over, and until when it holds. */
interface Handed { readonly launch: z.output<typeof launch>; until: number }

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
  // By Session, then by request of the Host. A Session may be asked for by two requests at once, each of which forgets
  // only its own.
  const launches = new Map<string, Map<string, Handed>>()
  const holds = new Set<string>()
  const forget = (sessionId: string, requestId: string) => {
    launches.get(sessionId)?.delete(requestId)
    if (launches.get(sessionId)?.size === 0) launches.delete(sessionId)
  }
  // The Host forgets what it handed over once a request is over. Should that never arrive, what a connection handed over
  // goes with the connection, and nothing holds past its time unless the request still runs.
  server.handle(hold, ({ holdId }) => {
    holds.add(holdId)
    return () => {
      holds.delete(holdId)
      for (const [sessionId, handed] of launches) {
        for (const [requestId, { launch: given }] of handed) if (given.holdId === holdId) forget(sessionId, requestId)
      }
    }
  })
  server.handle(prepare, (given) => {
    if (!holds.has(given.holdId)) return Promise.reject(new Error('The connection holds nothing'))
    const handed = launches.get(given.sessionId) ?? new Map<string, Handed>()
    // The newest goes last, and is the one a start takes.
    handed.delete(given.requestId)
    handed.set(given.requestId, { launch: given, until: Date.now() + given.forMs })
    launches.set(given.sessionId, handed)
    return Promise.resolve({})
  })
  server.handle(release, ({ sessionId, requestId }) => {
    forget(sessionId, requestId)
    return Promise.resolve({})
  })
  server.handle(renew, ({ sessionId, requestId, forMs }) => {
    const handed = launches.get(sessionId)?.get(requestId)
    if (handed) handed.until = Date.now() + forMs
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
    const now = Date.now()
    const handed = [...launches.get(String(request.metadata[sessionMetadataKey]))?.values() ?? []]
    const brought = handed.findLast(({ until }) => until > now)?.launch
    // The Session would otherwise go on without what the user gave it, and nobody would know.
    if (!brought) return Promise.reject(new Error('What this Session brings is not known'))
    return Promise.resolve({
      ...request, env, mcpServers: { ...request.mcpServers, ...brought.mcpServers },
      ...(brought.instructions === '' ? {} : { appendSystemPrompt: [...request.appendSystemPrompt ?? [], brought.instructions] }),
      ...launcherWith(brought.arguments),
    })
  })
}
