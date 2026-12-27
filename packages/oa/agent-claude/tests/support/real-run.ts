/** One private daemon, the Claude provider and the Host directory on the real `claude` command, for the optional relay runs. */
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  AgentId, ConversationFrame, HostId, OperationId, Pending, Row, SessionRef, SessionState, SupplierId,
} from '@openatelier/agent-contracts/public'
import { DirectoryHost } from '../../../agent-directory/src/directory.ts'
import { EarlierTexts } from '../../../agent-directory/src/earlier-texts.ts'
import { ExtensionStore } from '../../../agent-directory/src/extension-store.ts'
import { Extensions } from '../../../agent-directory/src/extensions.ts'
import { PluginCopies, SkillCopies } from '../../../agent-directory/src/plugin-copies.ts'
import { memorySecrets } from '../../../agent-directory/tests/support/extensions.ts'
import { IndexStore } from '../../../agent-directory/src/index-store.ts'
import { Roster } from '../../../agent-directory/src/roster.ts'
import { backendOf } from '../../../backend/tests/support/backend-of.ts'
import { PaseoRuntime } from '../../../paseo-runtime/src/runtime.ts'
import type { PaseoClient } from '../../../agent-directory-paseo/src/client.ts'
import type { Connection } from '../../../paseo-runtime/src/instance.ts'
import { serverResources } from '../../../paseo-runtime/src/resources.ts'
import { agentProvider } from '../../../agent-directory-paseo/src/provider.ts'
import { claudeCode } from '../../src/agent.ts'
import { claudeFiles } from '../../src/settings-files.ts'
import { standing } from '../../../agent-directory-paseo/tests/configured.ts'
import { connectionsOf, type SupplierConfig } from '../../src/suppliers.ts'
import { claudeEnvironment, redactor, type RelayEntry, relayModels } from './glm-relay.ts'

export const isEnabled = process.env.OA_REAL_CLAUDE_GLM === '1'
export const hostId = brandString<HostId>('host-real-glm')
export const agentId = brandString<AgentId>('claude-code')
const runtimeRoot = join(import.meta.dirname, '../../../paseo-runtime')
// The installed packages live under the repository's store, which is the deployment root here.
const repository = join(import.meta.dirname, '../../../../..')
// The cheapest model of the entry at the lowest effort it takes, since Paseo refuses `off` for it: the run checks the
// path, not the model.
const supplierId = brandString<SupplierId>('relay')
/** The same relay as a second connection, to move a Session to. */
export const otherSupplier = brandString<SupplierId>('other-relay')
/** A model of that connection the relay does not have. */
export const missingModel = 'no-such-model'
export const model = { supplierId, modelId: 'glm-5.3-flash[1m]', strengthId: 'low' }
export const replyMs = 180_000
export const restartMs = 150_000
const pollMs = 250
const protectedMs = 66_000

/** The published daemon-control module, typed as the runtime takes it. */
type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

/** @param redact The run's redaction.
 * @param error What the run failed with.
 * @returns The failure as it may be shown: only its redacted text goes on, never the original error.
 */
export function scrubbed(redact: (text: string) => string, error: unknown): Error {
  const texts: string[] = []
  // The directory shows a fixed message; what the daemon or its client said is the cause.
  let cause = error
  while (cause instanceof Error) {
    texts.push(cause.stack ?? cause.message)
    cause = cause.cause
  }
  if (cause !== undefined) texts.push(JSON.stringify(cause))
  return new Error(redact(texts.join('\nCaused by: ')))
}

/** Everything a run writes under its private root, and the evidence kept after it. */
export function workspace(entry: RelayEntry) {
  const redact = redactor(entry)
  // The runtime only accepts a canonical root, and /tmp is a link on macOS.
  const root = realpathSync(mkdtempSync('/tmp/oa-real-glm-'))
  const evidence = mkdtempSync('/tmp/oa-real-glm-evidence-')
  const paths = { data: join(root, 'data'), home: join(root, 'home'), work: join(root, 'work'), claude: join(root, 'claude'), index: join(root, 'index') }
  for (const path of Object.values(paths)) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(paths.data, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const record = (step: string, facts: unknown) => {
    appendFileSync(join(evidence, 'steps.jsonl'), redact(JSON.stringify({ at: new Date().toISOString(), step, facts })) + '\n')
  }
  // Connections each daemon generation saw: Paseo's own built-in plugins, and this provider's client, which every
  // subscription, read and write shares, so it connects once per generation.
  const connections = () => {
    const log = join(paths.data, 'paseo', 'daemon.log')
    const counts = new Map<number, { plugins: number; clients: number; mostActive: number }>()
    if (!existsSync(log)) return []
    for (const line of readFileSync(log, 'utf8').split('\n')) {
      if (!line.startsWith('{')) continue
      const entry = JSON.parse(line) as { pid?: number; msg?: string; clientId?: unknown; sessions?: { activeConnections?: number } }
      if (entry.pid === undefined) continue
      const count = counts.get(entry.pid) ?? { plugins: 0, clients: 0, mostActive: 0 }
      if (entry.msg === 'Client connected via hello') {
        const isPlugin = typeof entry.clientId === 'string' && entry.clientId.startsWith('plugin:')
        if (isPlugin) count.plugins++
        else count.clients++
      }
      count.mostActive = Math.max(count.mostActive, entry.sessions?.activeConnections ?? 0)
      counts.set(entry.pid, count)
    }
    return [...counts.values()].filter(count => count.plugins + count.clients > 0)
  }
  const keepLogs = () => {
    const home = join(paths.data, 'paseo')
    if (!existsSync(home)) return
    for (const file of readdirSync(home, { recursive: true, encoding: 'utf8' })) {
      if (file.endsWith('.log')) writeFileSync(join(evidence, file.replaceAll('/', '_')), redact(readFileSync(join(home, file), 'utf8')))
    }
  }
  return { root, evidence, paths, record, redact, keepLogs, connections }
}

type Run = ReturnType<typeof workspace>

/** The private daemon, the provider and the Host directory, as one Host start.
 * @param run Its workspace.
 * @param entry The relay.
 * @param secrets Where the keys of plugins and servers are.
 * @param launchers Connections with a command of their own, besides the relay.
 */
export async function start(run: Run, entry: RelayEntry, secrets = memorySecrets(), launchers: readonly SupplierConfig[] = []) {
  const { paths } = run
  const requireServer = createRequire(join(runtimeRoot, 'package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const clientUrl = pathToFileURL(requireServer.resolve('@getpaseo/client/node')).href
  const { createHostClient } = (await import(clientUrl)) as { createHostClient: () => Connection & PaseoClient }
  const warnings: string[] = []
  const report = (error: unknown) => { warnings.push(run.redact(String(error))) }
  const runtime = new PaseoRuntime({
    root: paths.data, channel: 'alpha', installationId: 'real-glm',
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {}, processStartedAt: async () => undefined,
    environment: {
      HOME: paths.home, PATH: process.env.PATH, LANG: process.env.LANG ?? 'en_US.UTF-8', TMPDIR: paths.home,
      HTTPS_PROXY: process.env.HTTPS_PROXY, HTTP_PROXY: process.env.HTTP_PROXY, NO_PROXY: '127.0.0.1,localhost',
    },
    timeoutMs: 60_000, retries: 1, retryDelayMs: 500, report,
    providers: {
      claude: {
        env: claudeEnvironment(paths.claude),
        ...(entry.disallowedTools ? { disallowedTools: entry.disallowedTools } : {}),
      },
    },
  })
  const store = await IndexStore.open(paths.index, hostId)
  const earlier = new EarlierTexts(join(paths.index, 'earlier'))
  const extensionStore = await ExtensionStore.open(paths.index)
  const copies = new PluginCopies(join(paths.index, 'plugins'))
  const skills = new SkillCopies(join(paths.index, 'skills'))
  const extensions = new Extensions(extensionStore, secrets, copies, skills, earlier)
  const options = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000, resources: extensions }
  const { ANTHROPIC_BASE_URL: baseUrl = '', ANTHROPIC_AUTH_TOKEN: key = '' } = entry.env
  const relay = { id: supplierId, label: 'Relay', baseUrl, credential: 'RELAY_KEY', models: relayModels(entry) }
  const otherRelay = { ...relay, id: otherSupplier, label: 'Other relay', models: [...relay.models, { id: missingModel, label: 'Missing' }] }
  const configs = [relay, otherRelay, ...launchers]
  const connections = connectionsOf(() => configs, { resolve: () => Promise.resolve({ value: key }) })
  const provider = agentProvider(claudeCode(claudeFiles(paths.claude), standing(connections)), runtime, options, report)
  const host = new DirectoryHost(store, new Roster([{ id: agentId, label: 'Claude' }]), 60_000, report, extensions)
  const unregister = host.register(provider)
  // A stop within the protection of a discovery (65 seconds) leaves the daemon to `stop-later.mjs`, which this run does
  // not start, so the protection is waited out.
  const stop = async () => {
    unregister()
    await host.close()
    const deadline = performance.now() + restartMs
    await new Promise(resolve => setTimeout(resolve, protectedMs))
    let activity = await runtime.inspect(AbortSignal.timeout(5_000))
    while (activity !== 'idle' && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      activity = await runtime.inspect(AbortSignal.timeout(5_000))
    }
    const signal = AbortSignal.timeout(20_000)
    await runtime.freeze(signal)
    return { activity, result: await runtime.stop('dispose', performance.now() + 15_000, signal) }
  }
  return { runtime, host, store, warnings, extensions, stop, backend: backendOf(runtime, hostId, join(paths.data, 'paseo')) }
}

/** Follows one Session and keeps its rows and open requests. */
export function follow(host: DirectoryHost, ref: SessionRef, run: Run) {
  const rows = new Map<string, Row>()
  const state = { session: {} as SessionState, pending: [] as readonly Pending[], frames: 0, failure: undefined as string | undefined }
  const controller = new AbortController()
  const apply = (frame: ConversationFrame) => {
    state.frames++
    if (frame.kind === 'baseline') {
      rows.clear()
      for (const row of frame.page.rows) rows.set(row.id, row)
      state.pending = frame.page.pending
      state.session = frame.page.state
    } else if (frame.kind === 'upsert') {
      rows.set(frame.row.id, frame.row)
    } else if (frame.kind === 'retire') {
      rows.delete(frame.id)
    } else if (frame.kind === 'state') {
      state.session = { ...state.session, ...frame.state }
    } else if (frame.kind === 'pending') {
      state.pending = frame.requests
    }
    appendFileSync(join(run.evidence, 'frames.jsonl'), run.redact(JSON.stringify(frame)) + '\n')
  }
  const done = (async () => {
    try {
      for await (const frame of host.follow(ref, undefined, controller.signal)) apply(frame)
    } catch (error) {
      if (!controller.signal.aborted) state.failure = run.redact(inspect(error))
    }
  })()
  const ordered = () => [...rows.values()].sort((a, b) => sequence(a) - sequence(b))
  const isKind = (row: Row, kind: string) => row.item.kind === 'update' && row.item.update.sessionUpdate === kind
  const textOf = (list: readonly Row[], kind: string) => list
    .flatMap(row => (row.item.kind === 'update' && row.item.update.sessionUpdate === kind && 'content' in row.item.update && row.item.update.content.type === 'text' ? [row.item.update.content.text] : []))
    .join('')
  const users = () => ordered().filter(row => isKind(row, 'user_message_chunk')).length
  // The rows after the newest user message.
  const turn = () => {
    const list = ordered()
    const last = list.findLastIndex(row => isKind(row, 'user_message_chunk'))
    return list.slice(last + 1)
  }
  const reply = () => textOf(turn(), 'agent_message_chunk')
  const text = (kind: string) => textOf(ordered(), kind)
  const kinds = () => [...new Set(ordered().map(row => (row.item.kind === 'update' ? row.item.update.sessionUpdate : row.item.kind)))]
  return { rows, state, ordered, text, reply, users, turn, kinds, close: async () => { controller.abort(); await done } }
}

/** @param path A JSON file.
 * @returns Its content, or undefined when it is missing.
 */
export function readJson(path: string): unknown {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}

/** @param row A conversation row, whose id ends with its first event's sequence.
 * @returns That sequence.
 */
function sequence(row: Row): number {
  return Number(row.id.slice(row.id.lastIndexOf(':') + 1))
}

/** A condition polled until it holds. */
type Check<T> = () => T | undefined | false | Promise<T | undefined | false>

/** @param condition What to wait for.
 * @param timeoutMs How long the model may take.
 * @param what Shown when it never comes.
 */
export async function until<T>(condition: Check<T>, timeoutMs: number, what: string): Promise<T> {
  const deadline = performance.now() + timeoutMs
  for (;;) {
    const value = await condition()
    if (value) return value
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
}

export const operation = (name: string) => brandString<OperationId>(`${name}-${randomBytes(4).toString('hex')}`)
export const prompt = (text: string) => ({ operationId: operation('send'), prompt: [{ type: 'text' as const, text }] })
