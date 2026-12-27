/**
 * Runs inside the private daemon, which compiles it. Gives an agent the environment of the connection it is on, or that
 * connection's own command, and the plugins, MCP servers, instructions and directories its Session brings. The Host hands
 * them over and they stay in this process's memory, so no key is ever written to the daemon's files. An agent that another
 * one creates with Paseo's own tools becomes a Session here, on the connection of the provider it was created on.
 * `src/supplier-names.ts` holds the same names for the Host.
 */
import { randomUUID } from 'node:crypto'
import { defineRpc, defineSubscription } from '@getpaseo/plugin'
import type { PluginServerContext, PluginSessionOpenRequest } from '@getpaseo/plugin/server'
import { z } from 'zod'

type McpServers = PluginSessionOpenRequest['mcpServers']

const supplierMetadataKey = 'oa.supplierId'
const movedMetadataPrefix = 'oa.connection.'
const moved = z.object({ suppliers: z.array(z.object({ supplierId: z.string() })).min(1) })
/** What the Host calls the agent's own account, which a Session on it does not name. */
const ownAccount = 'official'
const sessionMetadataKey = 'oa.sessionId'
const launchMetadataKey = 'oa.launch'
const placesMetadataKey = 'oa.places'
const modelMetadataKey = 'oa.model'
const texts = z.record(z.string(), z.string())
const supplied = z.object({
  provider: z.string(), supplierId: z.string(),
  environment: texts, command: z.array(z.string()).min(1).optional(),
})
const supply = defineRpc({ name: 'supply', input: supplied, output: z.object({}) })

const start = z.object({ environment: texts, arguments: z.array(z.string()) })
const connected = z.object({
  provider: z.string(), supplierId: z.string(), label: z.string(), isOffered: z.boolean(),
  places: texts.optional(), settings: z.string().optional(),
  /** What a start on it takes, by the model where that makes a difference. Absent while it cannot be started, such as without its key. */
  starts: z.object({ usual: start, byModel: z.record(z.string(), start) }).optional(),
})
type Connected = z.output<typeof connected>
const connect = defineRpc({ name: 'connect', input: z.object({ base: z.string(), connections: z.array(connected) }), output: z.object({}) })

const request = { sessionId: z.string(), requestId: z.string() }
const launch = z.object({
  ...request, holdId: z.string(), forMs: z.number().int().positive(),
  /** The daemon's provider and the connection it is for. A Session may move on before this lapses. */
  provider: z.string(), supplierId: z.string(),
  arguments: z.array(z.string()), settings: z.string().optional(), instructions: z.string(),
  mcpServers: z.record(z.string(), z.custom<McpServers[string]>()),
})
const prepare = defineRpc({ name: 'prepare', input: launch, output: z.object({}) })
/** The Host's answer to `hold` where a Session cannot be started. */
const refuse = defineRpc({ name: 'refuse', input: z.object({ agentId: z.string(), reason: z.string() }), output: z.object({}) })
const release = defineRpc({ name: 'release', input: z.object(request), output: z.object({}) })
const renew = defineRpc({ name: 'renew', input: z.object({ ...request, forMs: z.number().int().positive() }), output: z.object({}) })
const timedOut = defineRpc({ name: 'timeout', input: z.object({ agentId: z.string() }), output: z.object({ expired: z.boolean() }) })
const hold = defineSubscription({ name: 'hold', input: z.object({ holdId: z.string() }), event: z.object({ agentId: z.string(), provider: z.string() }) })
/** How long the Host is waited for when the daemon starts a Session by itself. */
const askedMs = 10_000

/** What one request of the Host handed over, and until when it holds. */
interface Handed { readonly launch: z.output<typeof launch>; until: number }

/** Drops the command the daemon found, with the script a runtime such as node would run, and leaves its arguments: they begin
 * with an option, or with the one word Codex is started with. */
const dropCommand = 'while [ "$#" -gt 0 ]; do case "$1" in -*|app-server) break;; esac; shift; done; '

/** @param words Words of a command line.
 * @returns Them as a shell takes them literally.
 */
function quoted(words: readonly string[]): string {
  return words.map(word => `'${word.replaceAll("'", String.raw`'\''`)}' `).join('')
}

/** A launcher that starts the agent with more arguments, which the daemon's saved options cannot take back, or starts
 * another command in its place with the daemon's own arguments.
 * @param command The command to start, with arguments that go first. Absent for the one the daemon found.
 * @param added Arguments that go after those of the daemon.
 * @param settings A JSON object with entries for `--settings`. The daemon may pass one of its own, such as for the fast
 * mode, and the agent goes by the last one alone, so the two are made one in which the daemon's entries win.
 * @returns A launcher without the private daemon's environment.
 */
function launcherWith(
  command: readonly string[] | undefined, added: readonly string[], settings?: string,
): Pick<PluginSessionOpenRequest, 'wrap'> {
  // The daemon also puts its id back into Codex's shell by a command-line override.
  const merge = settings === undefined ? [] : [
    '  elif [ "$count" -ge 2 ] && [ "$1" = --settings ]; then',
    '    theirs=$2; ours="${ours%\\}},${theirs#\\{}"; shift 2; count=$((count-2))',
  ]
  const clean = [
    ...settings === undefined ? [] : [`ours=${quoted([settings])}`],
    'count=$#',
    'while [ "$count" -gt 0 ]; do',
    '  if [ "$count" -ge 3 ] && [ "$1" = app-server ] && [ "$2" = -c ] && [ "$3" = "shell_environment_policy.set.PASEO_AGENT_ID=\\"$PASEO_AGENT_ID\\"" ]; then',
    '    shift 3; set -- "$@" app-server; count=$((count-3))',
    ...merge,
    '  else',
    '    word=$1; shift; set -- "$@" "$word"; count=$((count-1))',
    '  fi',
    'done',
    'if [ -n "$PASEO_AGENT_CWD" ]; then cd "$PASEO_AGENT_CWD" || exit 1; fi',
    'unset OLDPWD PASEO_HOME PASEO_AGENT_ID PASEO_AGENT_CWD PASEO_WORKSPACE_ID',
  ].join('\n')
  const start = command === undefined ? 'exec ' : `${dropCommand}exec ${quoted(command)}`
  const last = settings === undefined ? '' : ' --settings "$ours"'
  return { wrap: ['/bin/sh', '-c', `${clean}\n${start}"$@" ${quoted(added)}${last}`, 'sh'] }
}

/** @param base The daemon's provider an agent runs on.
 * @param provider A provider of the daemon.
 * @returns Whether it is that one, or that of a connection of the agent.
 */
function isOf(base: string, provider: string): boolean {
  return provider === base || provider.startsWith(`${base}-`)
}

export default function contribute(server: PluginServerContext): () => void {
  // By agent and connection: every agent calls its own account the same, and two may have a connection of one id.
  const suppliers = new Map<string, z.output<typeof supplied>>()
  const keyOf = (provider: string, supplierId: string) => JSON.stringify([provider, supplierId])
  /** What the Host last said of the connections, by the agent's provider. */
  const connections = new Map<string, readonly Connected[]>()
  const connectionsOf = (provider: string) => [...connections].find(([base]) => isOf(base, provider))?.[1] ?? []
  // By Session, then by request of the Host. A Session may be asked for by two requests at once, each of which forgets
  // only its own.
  const launches = new Map<string, Map<string, Handed>>()
  const expired = new Set<string>()
  server.handle(timedOut, ({ agentId }) => Promise.resolve({ expired: expired.has(agentId) }))
  const pending = new Set<{ agentId: string; provider: string }>()
  const holds = new Map<string, (asked: { agentId: string; provider: string }) => void>()
  /** Sessions that are being made, which are about to be opened for the first time. */
  const made = new Set<string>()
  /** Told when something is handed over for a Session the daemon waits to start. */
  const awaited = new Map<string, Set<() => void>>()
  /** Told why an agent the daemon waits to start cannot be. */
  const refused = new Map<string, (reason: Error) => void>()
  const forget = (sessionId: string, requestId: string) => {
    launches.get(sessionId)?.delete(requestId)
    if (launches.get(sessionId)?.size === 0) launches.delete(sessionId)
  }
  const broughtBy = (sessionId: string, provider: string) => {
    const now = Date.now()
    const given = [...launches.get(sessionId)?.values() ?? []]
    return given.findLast(({ launch, until }) => until > now && launch.provider === provider)?.launch
  }
  /** Asks the Host for what a Session brings: the daemon starts one by itself to tell it of an agent it follows, or to give it a
   * message that waited, which may take it to another provider. */
  const ask = async (agentId: string, sessionId: string, provider: string) => {
    const request = { agentId, provider }
    pending.add(request)
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    refused.set(agentId, reject)
    const waiting = awaited.get(sessionId) ?? new Set()
    awaited.set(sessionId, waiting.add(resolve))
    const timer = setTimeout(() => {
      expired.add(agentId)
      reject(new Error('Timed out waiting for the Host to supply the settings of the conversation'))
    }, askedMs)
    for (const askHost of holds.values()) askHost(request)
    try {
      await promise
    } finally {
      pending.delete(request)
      clearTimeout(timer)
      waiting.delete(resolve)
      if (waiting.size === 0) awaited.delete(sessionId)
      if (refused.get(agentId) === reject) refused.delete(agentId)
    }
  }
  // The Host forgets what it handed over once a request is over. Should that never arrive, what a connection handed over
  // goes with the connection, and nothing holds past its time unless the request still runs.
  server.handle(hold, ({ holdId }, { push }) => {
    // One that does not arrive ends the wait like a Host that does not answer.
    const notify = (asked: { agentId: string; provider: string }) => { push(asked).catch(() => {}) }
    holds.set(holdId, notify)
    for (const request of pending) notify(request)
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
    awaited.get(given.sessionId)?.forEach((resolve) => { resolve() })
    return Promise.resolve({})
  })
  server.handle(refuse, ({ agentId, reason }) => {
    refused.get(agentId)?.(new Error(reason))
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
  server.handle(supply, (given) => {
    suppliers.set(keyOf(given.provider, given.supplierId), given)
    return Promise.resolve({})
  })
  server.handle(connect, ({ base, connections: now }) => {
    connections.set(base, now)
    const known = new Set(now.map(({ supplierId }) => supplierId))
    // For the agent's own account nothing is handed over while it takes nothing, so what it took before must not stay.
    known.delete(ownAccount)
    for (const [key, { provider, supplierId }] of suppliers) {
      if (isOf(base, provider) && !known.has(supplierId)) suppliers.delete(key)
    }
    return Promise.resolve({})
  })
  server.addHook('agent.create.before', ({ request }) => {
    const { metadata = {}, config: { provider, model } } = request
    if (metadata[sessionMetadataKey] !== undefined) {
      made.add(String(metadata[sessionMetadataKey]))
      return Promise.resolve(request)
    }
    const known = connectionsOf(provider)
    const connection = known.find(candidate => candidate.provider === provider)
    if (!connection?.isOffered) {
      const others = known.filter(({ isOffered }) => isOffered).map(({ provider: id, label }) => `${id} (${label})`)
      const instead = others.length === 0 ? '' : ` Use one of these: ${others.join(', ')}.`
      return Promise.reject(new Error(`The user does not offer the provider ${provider} for new agents.${instead}`))
    }
    if (connection.starts === undefined) return Promise.reject(new Error(`${connection.label} cannot be started: its key is missing or its settings cannot be used`))
    const { supplierId, places } = connection
    const sessionId = randomUUID()
    made.add(sessionId)
    return Promise.resolve({ ...request, metadata: {
      ...metadata, [sessionMetadataKey]: sessionId, ...(supplierId === ownAccount ? {} : { [supplierMetadataKey]: supplierId }),
      ...(places === undefined ? {} : { [placesMetadataKey]: places }), ...(model === undefined ? {} : { [modelMetadataKey]: model }),
    } })
  })
  return server.addHook('agent.open.before', async ({ request }) => {
    const { purpose, provider, reason, metadata, labels, agentId } = request
    // Reading history starts no agent, and the provider says where it is kept.
    if (purpose === 'history') return request
    expired.delete(agentId)
    // Only an import may use a reservation label: ordinary agents can set labels on their children.
    const reservation = reason === 'import' ? labels[sessionMetadataKey] : undefined
    const session = reservation ?? metadata[sessionMetadataKey]
    const sessionId = session === undefined ? undefined : String(session)
    // One that is there already is opened as a new one where it moves to, and only the Host knows its connection there.
    const isMoving = reason === 'create' && sessionId !== undefined && !made.delete(sessionId)
    const isBringing = isMoving || metadata[launchMetadataKey] !== undefined
    if (isBringing && sessionId !== undefined && broughtBy(sessionId, provider) === undefined) await ask(agentId, sessionId, provider)
    const brought = sessionId === undefined ? undefined : broughtBy(sessionId, provider)
    // The Session would otherwise go on without what the user gave it, and nobody would know.
    if ((reservation !== undefined || isBringing) && brought === undefined) throw new Error('What this Session brings is not known')
    // Of a Session that moves here the metadata tells where it goes, under the name of this provider. One taken over has none
    // yet when it is opened, and names its connection by a label. An agent can give labels to those it creates, so no other
    // start goes by them.
    const movedHere = moved.safeParse(metadata[movedMetadataPrefix + provider]).data
    const named = brought?.supplierId ?? movedHere?.suppliers.at(-1)?.supplierId ?? metadata[supplierMetadataKey]
      ?? (reason === 'import' ? labels[supplierMetadataKey] ?? ownAccount : undefined)
    const isNamed = named !== undefined || sessionId !== undefined
    const connection = connectionsOf(provider).find(candidate => (
      isNamed ? candidate.supplierId === String(named ?? ownAccount) : candidate.provider === provider
    ))
    const supplierId = isNamed ? String(named ?? ownAccount) : connection?.supplierId
    const handed = supplierId === undefined ? undefined : suppliers.get(keyOf(provider, supplierId))
    const { usual, byModel = {} } = connection?.starts ?? {}
    const starts = byModel[String(metadata[modelMetadataKey])] ?? usual
    // What was handed over for this very start knows its model. What the daemon starts by itself goes by what was said last.
    const supplier = brought === undefined && connection !== undefined ? starts : handed ?? starts
    // Never falls back: the agent would otherwise run on the user's own account.
    if (!supplier) throw new Error('This connection has no key')
    const env = { ...request.env, ...supplier.environment }
    if (brought === undefined) {
      return { ...request, env, ...launcherWith(handed?.command, starts?.arguments ?? [], connection?.settings) }
    }
    return {
      ...request, env, mcpServers: { ...request.mcpServers, ...brought.mcpServers },
      ...(brought.instructions === '' ? {} : { appendSystemPrompt: [...request.appendSystemPrompt ?? [], brought.instructions] }),
      ...launcherWith(handed?.command, brought.arguments, brought.settings),
    }
  })
}
