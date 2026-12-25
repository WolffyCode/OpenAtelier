/**
 * Runs inside the private daemon, which compiles it. Gives an agent the environment of the connection its Session was
 * created with, or that connection's own command, and the plugins, MCP servers, instructions and directories the Session
 * brings. The Host hands them over just before they are needed and they stay in this process's memory, so no key is ever
 * written to the daemon's files.
 * `src/supplier-names.ts` holds the same names for the Host.
 */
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
const supplied = z.object({
  provider: z.string(), supplierId: z.string(),
  environment: z.record(z.string(), z.string()), command: z.array(z.string()).min(1).optional(),
})
const supply = defineRpc({ name: 'supply', input: supplied, output: z.object({}) })

const request = { sessionId: z.string(), requestId: z.string() }
const launch = z.object({
  ...request, holdId: z.string(), forMs: z.number().int().positive(),
  arguments: z.array(z.string()), settings: z.string().optional(), instructions: z.string(),
  mcpServers: z.record(z.string(), z.custom<McpServers[string]>()),
})
const prepare = defineRpc({ name: 'prepare', input: launch, output: z.object({}) })
const release = defineRpc({ name: 'release', input: z.object(request), output: z.object({}) })
const renew = defineRpc({ name: 'renew', input: z.object({ ...request, forMs: z.number().int().positive() }), output: z.object({}) })
const hold = defineSubscription({ name: 'hold', input: z.object({ holdId: z.string() }), event: z.object({}) })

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

export default function contribute(server: PluginServerContext): () => void {
  // By agent and connection: every agent calls its own account the same, and two may have a connection of one id.
  const suppliers = new Map<string, Pick<z.output<typeof supplied>, 'environment' | 'command'>>()
  const keyOf = (provider: string, supplierId: string) => JSON.stringify([provider, supplierId])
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
  server.handle(supply, ({ provider, supplierId, environment, command }) => {
    suppliers.set(keyOf(provider, supplierId), { environment, command })
    return Promise.resolve({})
  })
  return server.addHook('agent.open.before', ({ request }) => {
    // Reading history starts no agent, and the provider says where it is kept.
    if (request.purpose === 'history') return Promise.resolve(request)
    // Of a Session that moves here the metadata tells where it goes, under the name of this provider. One taken over has none
    // yet when it is opened, and names its connection by a label.
    const movedHere = moved.safeParse(request.metadata?.[movedMetadataPrefix + request.provider]).data
    const supplierId = movedHere?.suppliers.at(-1)?.supplierId
      ?? request.metadata?.[supplierMetadataKey]
      ?? request.labels[supplierMetadataKey]
    const own = { environment: {}, command: undefined }
    const suppliedTo = (id: string) => suppliers.get(keyOf(request.provider, id))
    const supplier = supplierId === undefined || supplierId === ownAccount
      ? suppliedTo(ownAccount) ?? own : suppliedTo(String(supplierId))
    // Never falls back: the agent would otherwise run on the user's own account.
    if (!supplier) return Promise.reject(new Error('This connection has no key'))
    const { command } = supplier
    const env = { ...request.env, ...supplier.environment }
    if (request.metadata?.[launchMetadataKey] === undefined) {
      return Promise.resolve({ ...request, env, ...launcherWith(command, []) })
    }
    const now = Date.now()
    const handed = [...launches.get(String(request.metadata[sessionMetadataKey]))?.values() ?? []]
    const brought = handed.findLast(({ until }) => until > now)?.launch
    // The Session would otherwise go on without what the user gave it, and nobody would know.
    if (!brought) return Promise.reject(new Error('What this Session brings is not known'))
    return Promise.resolve({
      ...request, env, mcpServers: { ...request.mcpServers, ...brought.mcpServers },
      ...(brought.instructions === '' ? {} : { appendSystemPrompt: [...request.appendSystemPrompt ?? [], brought.instructions] }),
      ...launcherWith(command, brought.arguments, brought.settings),
    })
  })
}
