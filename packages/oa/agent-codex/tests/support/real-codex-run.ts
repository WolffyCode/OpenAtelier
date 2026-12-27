/**
 * The real `codex` command on a private Paseo 0.22.4 daemon, the Codex provider and the Host directory, against the
 * scripted model of fake-responses.ts, for the suites that run it end to end. Optional and local only: it runs when
 * OA_REAL_CODEX=1 and a `codex` command is found.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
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
import { agentProvider } from '../../../agent-directory-paseo/src/provider.ts'
import type { PaseoClient } from '../../../agent-directory-paseo/src/client.ts'
import { backendOf } from '../../../backend/tests/support/backend-of.ts'
import { protectionMs } from '../../../paseo-runtime/src/activity.ts'
import { PaseoRuntime } from '../../../paseo-runtime/src/runtime.ts'
import type { Connection } from '../../../paseo-runtime/src/instance.ts'
import { serverResources } from '../../../paseo-runtime/src/resources.ts'
import { codex } from '../../src/agent.ts'
import { codexConfigFile } from '../../src/project-settings.ts'
import { standing } from '../../../agent-directory-paseo/tests/configured.ts'
import { connectionsOf } from '../../src/suppliers.ts'
import { offlineConfig, offlineKeyName, realCodex, writeOfflineCodex } from './offline-codex.ts'

export const command = realCodex()
export const isEnabled = process.env.OA_REAL_CODEX === '1' && command !== undefined
export const hostId = brandString<HostId>('host-real-codex')
export const agentId = brandString<AgentId>('codex')
const runtimeRoot = join(import.meta.dirname, '../../../paseo-runtime')
const repository = join(import.meta.dirname, '../../../../..')
export const model = { modelId: 'gpt-5.5', strengthId: 'low' }
export const supplierId = brandString<SupplierId>('relay')
export const relayModel = { supplierId, modelId: 'relay-model', strengthId: 'low' }
export const replyMs = 60_000
export const restartMs = 150_000
const pollMs = 200

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

/** Everything a run writes, under one private root.
 * @param parent Where the root goes. Codex's sandbox lets commands write in `/tmp` whatever the directory of the Session is.
 */
export function workspace(parent = '/tmp') {
  // The runtime only accepts a canonical root, and /tmp is a link on macOS.
  const root = realpathSync(mkdtempSync(join(parent, 'oa-real-codex-')))
  const paths = {
    data: join(root, 'data'), home: join(root, 'home'), work: join(root, 'work'), outside: join(root, 'outside'),
    codex: join(root, 'codex'), bin: join(root, 'bin'), index: join(root, 'index'), marks: join(root, 'marks'), homes: join(root, 'homes'),
  }
  for (const path of Object.values(paths)) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(paths.data, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  return { root, paths }
}

export type Run = ReturnType<typeof workspace>

/** @param run The run's directories.
 * @param port The fake endpoint's port, the only one Codex may reach.
 */
export function prepareCodex(run: Run, port: number): void {
  writeOfflineCodex(run.paths.bin, command!, port)
  writeFileSync(join(run.paths.codex, 'config.toml'), offlineConfig(port))
}

/** The private daemon, the provider and the Host directory, as one Host start. */
export async function start(run: Run, key: string, port: number, relayKey: string) {
  const { paths } = run
  const requireServer = createRequire(join(runtimeRoot, 'package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const clientUrl = pathToFileURL(requireServer.resolve('@getpaseo/client/node')).href
  const { createHostClient } = (await import(clientUrl)) as { createHostClient: () => Connection & PaseoClient }
  const warnings: string[] = []
  const report = (error: unknown) => { warnings.push(String(error)) }
  const local = '127.0.0.1,localhost'
  const runtime = new PaseoRuntime({
    root: paths.data, channel: 'alpha', installationId: 'real-codex',
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {}, processStartedAt: async () => undefined,
    // No proxy settings reach the daemon; the sandbox keeps Codex from the system's own.
    environment: { HOME: paths.home, PATH: `${paths.bin}:${process.env.PATH ?? ''}`, LANG: 'en_US.UTF-8', TMPDIR: paths.home, NO_PROXY: local },
    timeoutMs: 60_000, retries: 1, retryDelayMs: 500, report,
    providers: { codex: { env: { CODEX_HOME: paths.codex, [offlineKeyName]: key, NO_PROXY: local, no_proxy: local } } },
  })
  const store = await IndexStore.open(paths.index, hostId)
  const earlier = new EarlierTexts(join(paths.index, 'earlier'))
  const extensionStore = await ExtensionStore.open(paths.index)
  const copies = new PluginCopies(join(paths.index, 'plugins'))
  const skills = new SkillCopies(join(paths.index, 'skills'))
  const extensions = new Extensions(extensionStore, memorySecrets(), copies, skills, earlier)
  const options = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000, resources: extensions }
  const relay = {
    id: supplierId, label: 'Relay', baseUrl: `http://127.0.0.1:${port}/v1`, credential: 'RELAY_KEY',
    models: [{ id: relayModel.modelId, label: 'Relay model', strengths: [{ id: 'low', label: 'Low' }] }],
  }
  const connections = connectionsOf(() => [relay], () => paths.homes, { resolve: () => Promise.resolve({ value: relayKey }) })
  const provider = agentProvider(codex(codexConfigFile(paths.codex), standing(connections)), runtime, options, report)
  const host = new DirectoryHost(store, new Roster([{ id: agentId, label: 'Codex' }]), 60_000, report, extensions)
  const unregister = host.register(provider)
  const stop = async () => {
    unregister()
    await host.close()
    const deadline = performance.now() + restartMs
    // A catalog read just before is protected for a while, and a stop refused for it leaves the daemon running.
    await new Promise(resolve => setTimeout(resolve, protectionMs))
    let activity = await runtime.inspect(AbortSignal.timeout(5_000))
    while (activity !== 'idle' && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      activity = await runtime.inspect(AbortSignal.timeout(5_000))
    }
    const signal = AbortSignal.timeout(20_000)
    await runtime.freeze(signal)
    return await runtime.stop('dispose', performance.now() + 15_000, signal)
  }
  return { host, warnings, extensions, runtime, stop, backend: backendOf(runtime, hostId, join(run.paths.data, 'paseo')) }
}

const isUpdate = (row: Row, kind: string) => row.item.kind === 'update' && row.item.update.sessionUpdate === kind

/** Follows one Session and keeps its rows and open requests. */
export function follow(host: DirectoryHost, ref: SessionRef) {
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
  }
  const done = (async () => {
    try {
      for await (const frame of host.follow(ref, undefined, controller.signal)) apply(frame)
    } catch (error) {
      if (!controller.signal.aborted) state.failure = String(error)
    }
  })()
  const ordered = () => [...rows.values()].sort((a, b) => a.order - b.order)
  const textOf = (list: readonly Row[], kind: string) => list.flatMap(row => (
    row.item.kind === 'update' && row.item.update.sessionUpdate === kind && 'content' in row.item.update && row.item.update.content.type === 'text'
      ? [row.item.update.content.text] : []
  )).join('')
  const users = () => ordered().filter(row => isUpdate(row, 'user_message_chunk')).length
  const turn = () => {
    const list = ordered()
    return list.slice(list.findLastIndex(row => isUpdate(row, 'user_message_chunk')) + 1)
  }
  const tools = () => turn().flatMap(row => (row.item.kind === 'update' && row.item.update.sessionUpdate === 'tool_call' ? [row.item.update] : []))
  const messageIds = () => [...new Set(ordered().flatMap(({ item }) => (
    item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' && item.update.messageId ? [item.update.messageId] : []
  )))]
  return {
    rows, state, users, turn, tools, messageIds, ordered,
    text: (kind: string) => textOf(ordered(), kind),
    reply: () => textOf(turn(), 'agent_message_chunk'),
    thought: () => textOf(turn(), 'agent_thought_chunk'),
    close: async () => { controller.abort(); await done },
  }
}

/** A condition polled until it holds. */
type Check<T> = () => T | undefined | false | Promise<T | undefined | false>

export async function until<T>(condition: Check<T>, timeoutMs: number, what: string): Promise<T> {
  const deadline = performance.now() + timeoutMs
  for (;;) {
    const value = await condition()
    if (value) return value
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
}

/** A hook as Codex lists it for a directory. */
export interface ListedHook {
  readonly key: string
  readonly currentHash: string
  readonly trustStatus: string
}

/** Asks Codex's own app server, as the run's `codex` command, which hooks it finds for a directory.
 * @param run The run's directories.
 * @param cwd The directory, trusted for this start as a Session there is.
 * @returns Its hooks, with the hash a user trusts one by.
 */
export async function hooksOf(run: Run, cwd: string): Promise<ListedHook[]> {
  const { paths } = run
  const env = { PATH: `${paths.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: paths.home, CODEX_HOME: paths.codex }
  const child = spawn(join(paths.bin, 'codex'), ['app-server', '-c', `projects={${JSON.stringify(cwd)}={trust_level="trusted"}}`], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
  })
  try {
    const answers = new Map<number, (result: unknown) => void>()
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as { id?: number; method?: string; result?: unknown }
      if (message.id !== undefined && message.method === undefined) answers.get(message.id)?.(message.result)
    })
    const call = (id: number, method: string, params: unknown) => new Promise<unknown>((resolve) => {
      answers.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
    })
    await call(1, 'initialize', { clientInfo: { name: 'oa-test', title: 'oa-test', version: '1' }, capabilities: { experimentalApi: true } })
    child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`)
    const listed = await call(2, 'hooks/list', { cwds: [cwd] }) as { data: { hooks: ListedHook[] }[] }
    return listed.data.flatMap(({ hooks }) => hooks)
  } finally {
    child.kill()
  }
}

/** @param root A run's root.
 * @param secret A value that must not be written down.
 * @returns The files under the root that hold it.
 */
export function filesHolding(root: string, secret: string): string[] {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter(file => file.isFile())
  return files.map(file => join(file.parentPath, file.name)).filter(path => readFileSync(path).includes(secret))
}

export const operation = (name: string) => brandString<OperationId>(`${name}-${randomBytes(4).toString('hex')}`)
export const prompt = (text: string) => ({ operationId: operation('send'), prompt: [{ type: 'text' as const, text }] })
export const optionOf = (request: Pending, kind: 'allow_once' | 'reject_once') => (
  request.kind === 'permission' ? request.options.find(option => option.kind === kind) : undefined
)
