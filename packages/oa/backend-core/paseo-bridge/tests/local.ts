/** The official client and daemon with a private local stdio provider, in a throwaway data root. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { methods, type Args, type BackendHandlers, type TimelineWatch } from '@openatelier/contracts-backend'
import { openCanvas } from '@openatelier/backend-core-layout'
import { openDataRoot, readHostId } from '@openatelier/backend-core-configuration'
import { localWorker } from '@openatelier/backend-core-guard'
import type { ProcessHost } from '@openatelier/paseo-service-runtime'
import { privatePath, unavailable } from './commands.ts'
import { removeLeftover } from './leftover.ts'
import { bind } from '../src/bridge.ts'
import type { LocalConfiguration } from '../src/index.ts'

/** What this package and the canvas serve. */
export type Served = Omit<BackendHandlers, typeof methods.readPreferences | typeof methods.editPreferences | typeof methods.grantFile>

export function localHost(dataRoot: string): ProcessHost {
  const worker = localWorker(dataRoot)
  return { ...worker, release: worker.stop }
}

export function layoutBackend(root: string) {
  return openCanvas(root, readHostId(root)).backend
}

/** Inspect the same native client as the caller, including after a reconnect. */
export function instrument(config: Parameters<typeof bind>[0], runtime: Parameters<typeof bind>[1]) {
  let link: AbortSignal | undefined
  const bridge = bind(config, {
    ...runtime,
    connect(signal, owner) {
      link = owner
      return runtime.connect(signal, owner)
    },
  })
  return { ...bridge, connection() {
    assert.ok(link)
    return runtime.connect(undefined, link)
  } }
}

export function fixture(t: TestContext): LocalConfiguration {
  const root = realpathSync(mkdtempSync('/tmp/oa-bridge-'))
  const dataRoot = join(root, 'data')
  process.env.OA_DATA_ROOT = dataRoot
  openDataRoot()
  const home = join(dataRoot, 'home')
  const workspacePath = join(root, 'work')
  const bin = join(root, 'bin')
  for (const dir of [home, workspacePath, bin]) mkdirSync(dir, { mode: 0o700 })
  writeFileSync(join(home, 'fixture'), 'test')
  const source = readFileSync(new URL('./provider.mjs', import.meta.url), 'utf8')
  const codex = '#!' + process.execPath + '\n' + source
  writeFileSync(join(bin, 'codex'), codex, { mode: 0o700 })
  writeFileSync(join(bin, 'claude'), unavailable, { mode: 0o700 })
  const path = privatePath(bin, { codex, claude: unavailable })
  const saved = { ...process.env }
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env, { HOME: home, SHELL: '/bin/zsh', PATH: path, TMPDIR: root, OA_DATA_ROOT: dataRoot })
  writeFileSync(join(home, '.zshenv'), 'unsetopt GLOBAL_RCS\n')
  t.after(() => {
    for (const key of Object.keys(process.env)) delete process.env[key]
    Object.assign(process.env, saved)
    removeLeftover(dataRoot)
    assert.equal(existsSync(join(dataRoot, 'paseo/paseo.pid')), false)
    rmSync(root, { recursive: true })
  })
  return {
    workspacePath, providers: [{ id: 'codex', family: 'codex', model: 'fixture' }],
  }
}

export async function setup(t: TestContext, backend: Served, provider = 'codex') {
  const { workspace } = await backend[methods.bootstrap]()
  assert.ok(workspace)
  await t.waitFor(async () => {
    const catalog = await backend[methods.providers]({ cwd: workspace.cwd })
    assert.equal(catalog.entries.find(row => row.provider === provider)?.status, 'ready')
  }, { timeout: 15_000 })
  return {
    cwd: workspace.cwd,
    agentId: randomUUID(), workspaceId: workspace.id, initialPrompt: '  dsh:demo 和 oa:demo  ',
    idempotencyKey: randomUUID(), clientMessageId: randomUUID(), provider,
  } satisfies Args<typeof methods.create>[0]
}

export function received() {
  const contents = readFileSync(join(process.env.OA_DATA_ROOT!, 'home', 'received'), 'utf8')
  return contents.trim().split('\n').map(line => JSON.parse(line))
}

export async function observe(stream: TimelineWatch) {
  const reader = stream[Symbol.asyncIterator]()
  const first = await reader.next()
  assert.equal(first.done, false)
  assert.equal(first.value.kind, 'snapshot')
  return reader
}

export const tail = { direction: 'tail', limit: 40, projection: 'projected', wholeTurns: true } as const

/** Stub runtimes never need deployment settings. */
export function stubConfiguration(workspacePath = '/work', dataRoot = '/data') {
  async function unused(): Promise<never> { throw new Error('Unexpected access to local configuration') }
  return { workspacePath, dataRoot, launch: unused, readProtection: unused }
}
