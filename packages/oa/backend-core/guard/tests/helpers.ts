import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { observeLaunch, recordChildren } from './birth.ts'
import { history } from './trace.ts'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, launchGuard, processes, signal, type Identity, type Launch } from '../src/index.ts'

recordChildren()

export async function until<T>(read: () => T | Promise<T>, timeout = 10_000) {
  const end = performance.now() + timeout
  do {
    const result = await read()
    if (result) return result as NonNullable<T>
    await delay(20)
  } while (performance.now() < end)
  throw new Error('等待状态变化超时')
}

export function temporary() {
  const root = realpathSync(mkdtempSync('/tmp/guard-'))
  const preload = new URL('./preload.ts', import.meta.url).href
  const env = { NODE_OPTIONS: `--import=${preload}`, HOME: root, OA_DATA_ROOT: root, PATH: '/usr/bin:/bin' }
  return { root, env }
}

export async function suite(t: TestContext) {
  const { root, env } = temporary()
  const key = crypto.randomUUID()
  const spec = (name: string) => ({
    program: join(import.meta.dirname, 'fixture.ts'), args: [name], input: 'bootstrap-' + name,
    env: { ...env, TEST_TOKEN: key },
  })
  const config: Launch = { root, version: 'a', versions: { example: 1 }, backend: spec('backend') }
  const records = join(root, 'events')
  function events() {
    if (!existsSync(records)) return []
    return readFileSync(records, 'utf8').trim().split('\n').map(line => JSON.parse(line) as {
      event: string
      name: string
      mode: string
      identity: Identity
      shell?: Identity
    })
  }
  const guards: Identity[] = []
  async function launch(options = config) {
    const opened = await observeLaunch(root, () => launchGuard(options))
    guards.push(opened.guard)
    return { ...opened, client: guardClient(opened.guard.path) }
  }
  function empty() {
    const table = processes()
    const all = [...guards, ...history(root), ...events().flatMap(row => row.shell ? [row.identity, row.shell] : [row.identity])]
    return !all.some(target => alive(target, table))
  }
  const first = await launch()
  assert.ok(first.state === 'started')
  t.after(async () => {
    for (const name of readdirSync(root)) if (name.endsWith('.hold')) rmSync(join(root, name))
    for (const row of history(root)) {
      if (row.event === 'daemon.ts' && alive(row)) signal(row, 'SIGTERM')
    }
    await until(empty, 15_000)
    rmSync(root, { recursive: true, force: true })
  })
  const [host, service] = await Promise.all(['host', 'service'].map(name => first.client.start(name, spec(name))))
  assert.ok(host && service)
  const backend = await first.client.get('backend')
  assert.ok(backend)
  return { ...first, host, service, backend, key, spec, launch, config, events, empty }
}
