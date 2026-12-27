/**
 * Claude Code and Codex behind the released private daemon and the directory, as the Host has them. The commands are stand-ins
 * (`stand-in-cli.mjs`): no agent, account or network is used.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Destination, HostId, PublicUpdate, SessionRef, SupplierId, WhenBusy } from '@openatelier/agent-contracts/public'
import { claudeCode, claudeCodeId } from '../../../agent-claude/src/agent.ts'
import { claudeFiles } from '../../../agent-claude/src/settings-files.ts'
import { connectionsOf as claudeConnections } from '../../../agent-claude/src/suppliers.ts'
import { codex, codexId } from '../../../agent-codex/src/agent.ts'
import { codexConfigFile } from '../../../agent-codex/src/project-settings.ts'
import { connectionsOf as codexConnections } from '../../../agent-codex/src/suppliers.ts'
import { follow, prompt, until, workspace } from '../../../agent-codex/tests/support/real-codex-run.ts'
import { DirectoryHost } from '../../../agent-directory/src/directory.ts'
import { EarlierTexts } from '../../../agent-directory/src/earlier-texts.ts'
import { ExtensionStore } from '../../../agent-directory/src/extension-store.ts'
import { Extensions } from '../../../agent-directory/src/extensions.ts'
import { IndexStore } from '../../../agent-directory/src/index-store.ts'
import { PluginCopies, SkillCopies } from '../../../agent-directory/src/plugin-copies.ts'
import { Roster } from '../../../agent-directory/src/roster.ts'
import { memorySecrets } from '../../../agent-directory/tests/support/extensions.ts'
import { backendOf } from '../../../backend/tests/support/backend-of.ts'
import type { Connection } from '../../../paseo-runtime/src/instance.ts'
import { serverResources } from '../../../paseo-runtime/src/resources.ts'
import { PaseoRuntime } from '../../../paseo-runtime/src/runtime.ts'
import { stopLeftDaemon } from '../../../paseo-runtime/tests/support/left-daemon.ts'
import type { PaseoClient } from '../../src/client.ts'
import { agentProvider, newTraffic } from '../../src/provider.ts'
import { ownProvidersOf } from '../../src/suppliers.ts'
import { standing } from '../configured.ts'

const standIn = join(import.meta.dirname, 'stand-in-cli.mjs')
/** A start of a stand-in, or a message it was given. */
export interface Note {
  readonly kind: string
  readonly name: string
  /** The key it was started with, if any. */
  readonly key: string
  readonly home: string
  readonly session: string
  readonly text: string
  readonly sandbox?: string
  readonly mode?: string
  readonly model?: string
  /** Of a call of a tool: which one and how it came back. */
  readonly tool?: string
  readonly isError?: boolean
}
export const hostId = brandString<HostId>('host-moves')
const runtimeRoot = join(import.meta.dirname, '../../../paseo-runtime')
const repository = join(import.meta.dirname, '../../../../..')
export const replyMs = 20_000
/** The key of every connection that has one. */
export const key = 'key-of-no-endpoint'
type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']
export const supplier = (id: string) => brandString<SupplierId>(id)
export const signal = AbortSignal.timeout(5 * 60_000)

/** Both commands, their models and one daemon, which outlives a Host as in the application. */
export async function machine(cloud = '', version = '0.177.4') {
  const { root, paths } = workspace()
  const [work, own, log] = ['claude-work', 'claude-own', 'log'].map(name => join(root, name)) as [string, string, string]
  for (const path of [work, own]) mkdirSync(path)
  writeFileSync(log, '')
  for (const name of ['claude', 'codex']) {
    const command = join(paths.bin, name)
    writeFileSync(command, `#!/bin/sh\nexec '${process.execPath}' '${standIn}' ${name} "$@"\n`)
    chmodSync(command, 0o755)
  }
  /** What the stand-ins noted of one kind, in order. */
  const noted = (kind: string) => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Note).filter(note => note.kind === kind)
  const requireServer = createRequire(join(runtimeRoot, 'package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const { createHostClient } = (await import(pathToFileURL(requireServer.resolve('@getpaseo/client/node')).href)) as {
    createHostClient: () => Connection & PaseoClient & Pick<ReturnType<typeof import('@getpaseo/client/node').createHostClient>, 'uploadFile'>
  }
  const warnings: string[] = []
  const report = (error: unknown) => { warnings.push(String(error)) }
  const start = async (configurationDelay = 0) => {
    const runtime = new PaseoRuntime({
      root: paths.data, channel: 'alpha', installationId: 'moves', control, client: createHostClient,
      server: serverResources(repository, controlUrl), command: process.execPath, executable: 'node', stopLater: () => {},
      processStartedAt: async () => undefined, timeoutMs: 60_000, retries: 1, retryDelayMs: 500, report,
      environment: {
        HOME: paths.home,
        // Nothing but the stand-ins and the system's own: a command of the user's must never be found.
        PATH: `${paths.bin}:/usr/bin:/bin`, LANG: 'en_US.UTF-8', TMPDIR: paths.home,
      },
      providers: {
        claude: { env: { CLAUDE_CONFIG_DIR: own, STAND_IN_LOG: log, ...cloud ? { [cloud]: '1' } : {} } },
        codex: { env: { CODEX_HOME: paths.codex, STAND_IN_LOG: log, STAND_IN_VERSION: version } },
      },
    })
    const store = await IndexStore.open(paths.index, hostId)
    const extensions = new Extensions(
      await ExtensionStore.open(paths.index), memorySecrets(), new PluginCopies(join(paths.index, 'plugins')),
      new SkillCopies(join(paths.index, 'skills')), new EarlierTexts(join(paths.index, 'earlier')),
    )
    const keys = { resolve: (ref: unknown) => Promise.resolve(String(ref).includes('NONE') ? undefined : { value: key }) }
    const relay = {
      id: 'relay', label: 'Relay', baseUrl: 'http://127.0.0.1:9/v1', credential: 'RELAY_KEY',
      models: [{ id: 'relay-model', label: 'Relay model', strengths: [{ id: 'low', label: 'Low' }] }],
    }
    const launched = {
      id: 'work', label: 'Work', launch: { command: join(paths.bin, 'claude'), configDirectory: work }, models: [{ id: 'work-model', label: 'Work model' }],
    }
    const shared = { ...relay, models: [{ id: 'glm-5.3-flash[1m]', label: 'GLM' }] }
    const claude = claudeCode(claudeFiles(own), standing(claudeConnections(() => [launched, shared], keys)))
    const codexAgent = codex(
      codexConfigFile(paths.codex), standing(codexConnections(() => [relay, { ...relay, id: 'keyless', label: 'Keyless', credential: 'NONE' }], () => paths.homes, keys)),
    )
    const agents = [{ id: claudeCodeId, label: 'Claude' }, { id: codexId, label: 'Codex' }]
    const host = new DirectoryHost(store, new Roster(agents), 60_000, report, extensions)
    const options = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000, resources: extensions, traffic: newTraffic() }
    const lifetime = new AbortController()
    for (const agent of [claude, codexAgent]) await runtime.setConnections(agent.provider, ownProvidersOf(agent))
    if (configurationDelay) {
      const lease = await runtime.acquire(lifetime.signal)
      await new Promise(resolve => setTimeout(resolve, configurationDelay))
      lease.release()
    }
    const leave = [claude, codexAgent].map(agent =>
      host.register(agentProvider(agent, runtime, { ...options, lifetime: lifetime.signal }, report)))
    const stop = async () => {
      lifetime.abort()
      leave.forEach((end) => { end() })
      await host.close()
      // Otherwise it would start the daemon again once that is stopped.
      await runtime.freeze(AbortSignal.timeout(replyMs))
      await runtime.stop('dispose', performance.now() + replyMs, AbortSignal.timeout(replyMs))
    }
    return { host, stop, runtime, backend: backendOf(runtime, hostId, join(paths.data, 'paseo')) }
  }
  /** Transcripts a home has, by the directory they are in. */
  const transcripts = (home: string, directory: string) => {
    const path = join(home, directory)
    return existsSync(path) ? readdirSync(path, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.jsonl')).length : 0
  }
  const stopDaemon = () => stopLeftDaemon({ OA_DATA_ROOT: paths.data })
  const close = async () => {
    await stopDaemon()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
  return { paths, noted, warnings, start, stopDaemon, close, transcripts, homes: { own, work, codex: paths.codex, relay: join(paths.homes, 'relay') } }
}

/** One conversation with an open window, and what its list entry says. */
export function windowOn(host: DirectoryHost, ref: SessionRef) {
  const view = follow(host, ref)
  const entry = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)!
  const send = (text: string, to?: Destination, whenBusy?: WhenBusy) => (
    host.send(ref, { ...prompt(text), ...(to ? { to } : {}), ...(whenBusy ? { whenBusy } : {}) }, signal)
  )
  const answered = async (text: string, reply: string, to?: Destination) => {
    // Messages from before the window opened are not counted as new ones.
    await until(() => view.state.frames > 0, replyMs, 'the history')
    const before = view.users()
    await send(text, to)
    await until(async () => view.users() === before + 1 && view.reply() === reply && (await entry()).status === 'idle', replyMs, `the answer to ${text}`)
  }
  const changes = () => view.ordered().flatMap(({ item }) => {
    const update: PublicUpdate | undefined = item.kind === 'update' ? item.update : undefined
    return update?.sessionUpdate === 'agent_change' ? [[update.from?.agentId, update.from?.supplierId, update.to?.agentId, update.to?.supplierId]] : []
  })
  return { ...view, entry, send, answered, changes }
}
