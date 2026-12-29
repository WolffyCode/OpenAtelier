import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, launchGuard, processes, type Identity, type Launch } from '../src/index.ts'

export async function until<T>(read: () => T | Promise<T>) {
  const end = performance.now() + 10_000
  do {
    const result = await read()
    if (result) return result as NonNullable<T>
    await delay(20)
  } while (performance.now() < end)
  throw new Error('等待状态变化超时')
}

export function temporary() {
  const root = mkdtempSync('/tmp/guard-')
  const env = { HOME: root, OA_DATA_ROOT: root, PATH: '/usr/bin:/bin' }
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
    const opened = await launchGuard(options)
    guards.push(opened.guard)
    return { ...opened, client: guardClient(opened.guard.path) }
  }
  function empty() {
    const table = processes()
    const all = [...guards, ...events().flatMap(row => row.shell ? [row.identity, row.shell] : [row.identity])]
    return !all.some(target => alive(target, table)) && ![...table.values()].some(row => all.some(target => target.pid === row.parent))
  }
  const first = await launch()
  t.after(async () => {
    if (alive(first.guard)) await first.client.quit()
    await until(empty)
    rmSync(root, { recursive: true, force: true })
  })
  const [host, service] = await Promise.all(['host', 'service'].map(name => first.client.start(name, spec(name))))
  assert.ok(host && service)
  const backend = await first.client.get('backend')
  assert.ok(backend)
  return { ...first, host, service, backend, key, spec, launch, config, events, empty }
}
