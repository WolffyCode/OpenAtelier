/**
 * The desktop package leaves out Paseo's bundled plugins: several of them read local credentials or reach vendor
 * services. Paseo starts each one under its own try, so the daemon must still start, serve a client and stop.
 */
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { supplierPlugin } from '../src/supplier-names.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const serverName = '@getpaseo/server'
/** The directory the desktop package leaves out, relative to the server package. */
const bundledPlugins = join('dist', 'server', 'builtin-plugins')
const startMs = 90_000
const stopMs = 30_000

function packageRoot(file: string): string {
  let directory = dirname(file)
  while (!existsSync(join(directory, 'package.json'))
    || (JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { name?: string }).name !== serverName) {
    directory = dirname(directory)
  }
  return directory
}

/**
 * Copy the installed server package without its bundled plugins into a deployment of its own. Its dependencies stay
 * where pnpm installed them, linked beside the copy as pnpm links them beside the original.
 * @returns The daemon-control module of the copy and the copied package.
 */
function serverWithoutBundledPlugins(deployment: string) {
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const entry = realpathSync(requireServer.resolve(serverName + '/daemon-control'))
  const installed = packageRoot(entry)
  const siblings = dirname(dirname(installed))
  const modules = join(deployment, 'node_modules')
  mkdirSync(join(modules, '@getpaseo'), { recursive: true })
  for (const name of readdirSync(siblings)) {
    if (name !== '@getpaseo') symlinkSync(realpathSync(join(siblings, name)), join(modules, name))
  }
  for (const name of readdirSync(join(siblings, '@getpaseo'))) {
    if (name !== 'server') symlinkSync(realpathSync(join(siblings, '@getpaseo', name)), join(modules, '@getpaseo', name))
  }
  const copy = join(modules, '@getpaseo', 'server')
  cpSync(installed, copy, { recursive: true, filter: source => relative(installed, source) !== bundledPlugins })
  return { controlUrl: pathToFileURL(join(copy, relative(installed, entry))).href }
}

function daemonLog(home: string): { msg?: string; clientId?: unknown }[] {
  const log = join(home, 'daemon.log')
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8').split('\n').filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as { msg?: string; clientId?: unknown })
}

for (const kind of ['desktop', 'web']) test(`${kind} starts, serves a client and stops without Paseo bundled plugins`, { timeout: startMs + stopMs }, async (context) => {
  const { root, env } = isolation(context)
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const deployment = kind === 'desktop' ? join(root, 'deployment') : join(import.meta.dirname, '../../../..')
  const controlUrl = kind === 'desktop' ? serverWithoutBundledPlugins(deployment).controlUrl
    : pathToFileURL(realpathSync(createRequire(import.meta.url).resolve(serverName + '/daemon-control'))).href
  const control = (await import(controlUrl)) as Control
  const reports: string[] = []
  const runtime = new PaseoRuntime({
    root: env.OA_DATA_ROOT, channel: 'alpha', installationId: 'bundled-plugins',
    control, client: createHostClient, server: serverResources(deployment, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {}, processStartedAt: async () => undefined,
    environment: { HOME: env.HOME, PATH: env.PATH, TMPDIR: env.TMPDIR, LANG: 'en_US.UTF-8' },
    timeoutMs: startMs, retries: 0, retryDelayMs: 0, report: (error) => { reports.push(String(error)) },
  })
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  assert.equal(lease.lost.aborted, false)
  lease.release()
  const stopped = await runtime.stop('quit', performance.now() + stopMs, AbortSignal.timeout(stopMs))
  assert.deepEqual(stopped, { kind: 'stopped' })
  const entries = daemonLog(join(env.OA_DATA_ROOT, 'paseo'))
  assert.equal(entries.filter(entry => entry.msg === 'Failed to start built-in plugin').length, 21)
  const clients = entries.map(entry => entry.clientId).filter(id => typeof id === 'string')
  assert.deepEqual([...new Set(clients.filter(id => id.startsWith('plugin:')))], [`plugin:${supplierPlugin}`])
  assert.deepEqual(reports, [])
})
