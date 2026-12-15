/** Compare descendant reports against the independent process launch journal. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TestContext } from 'vitest'

const fixture = fileURLToPath(new URL('./fake-process.mjs', import.meta.url))
const guard = new URL('./guard.mjs', import.meta.url).href
const localhost = '127.0.0.1'
const reserved = new Set([6767, 7897])

interface Observation {
  event: string
  launch: string
  run: string
  role: string
  generation: number
  thread: number
  pid: number
  parent: number
  child?: string
  probes?: string[]
  code?: number
  layer?: string
}

async function listener(context: TestContext) {
  let hits = 0
  const server = createServer((_request, response) => {
    hits++
    response.writeHead(204).end()
  })
  server.listen(0, localhost)
  await once(server, 'listening')
  context.onTestFinished(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  assert.ok(!reserved.has(address.port))
  return { port: address.port, hits: () => hits }
}

/** @param context Test owning the four loopback listeners.
 * @param root Private test directory.
 * @param scenario Failure injection for the second worker or CLI.
 * @returns Run settings and traffic observed outside the guarded tree.
 */
export async function network(context: TestContext, root: string, scenario: string) {
  const allowed = await listener(context)
  const bait = await listener(context)
  const outside = await listener(context)
  const socket = createSocket('udp4')
  let datagrams = 0
  socket.on('message', () => { datagrams++ })
  socket.bind(0, localhost)
  await once(socket, 'listening')
  context.onTestFinished(() => socket[Symbol.asyncDispose]())
  const udp = socket.address().port
  assert.ok(!reserved.has(udp))
  const settings = {
    run: randomUUID(), scenario, fixture, journal: join(root, 'traffic.jsonl'),
    allowed: allowed.port, bait: bait.port, outside: outside.port, udp,
  }
  return {
    settings,
    read() {
      const lines = readFileSync(settings.journal, 'utf8').split('\n')
      const events: Observation[] = lines.filter(Boolean).map(line => JSON.parse(line))
      return { events, run: settings.run, received: allowed.hits(), escaped: bait.hits() + outside.hits() + datagrams }
    },
  }
}

type Capture = Awaited<ReturnType<typeof network>>

/** @param settings Per-test listener addresses and journal.
 * @param environment Sanitized launch inputs.
 * @returns PID of the only process started directly by the harness.
 */
export async function runHost(settings: Capture['settings'], environment: NodeJS.ProcessEnv) {
  const config = { ...settings, role: 'host', generation: 1, launch: randomUUID(), parent: process.pid }
  const env = { ...environment, OA_TEST_NETWORK: JSON.stringify(config) }
  const host = spawn(process.execPath, ['--import', guard, fixture, 'host', '1'], { env, stdio: 'inherit' })
  const [code, signal] = await once(host, 'close')
  assert.equal(signal, null)
  assert.equal(code, 0)
  assert.ok(host.pid)
  return { ...config, thread: 0, pid: host.pid }
}

/** @param evidence Parent observations and guarded child reports.
 * @param host Independently observed root PID and launch identity.
 */
export function verifyTraffic(evidence: ReturnType<Capture['read']>, host: Awaited<ReturnType<typeof runHost>>) {
  const { events, run, received, escaped } = evidence
  assert.ok(events.every(entry => entry.run === run))
  assert.ok(!events.some(entry => entry.event === 'uncovered'), 'unmonitored process')
  const starts = events.filter(entry => entry.event === 'spawn')
  const launches = events.filter(entry => entry.event === 'launch')
  assert.equal(starts.length, launches.length)
  const expected = [host, ...starts]
  assert.equal(new Set(expected.map(entry => entry.launch)).size, expected.length)
  for (const start of expected) {
    const reports = events.filter(entry => entry.launch === start.launch && entry.pid === start.pid && entry.thread === start.thread
      && entry.generation === start.generation && entry.role === start.role && entry.parent === start.parent)
    const ready = reports.filter(entry => entry.event === 'ready')
    assert.equal(ready.length, 1, 'missing or duplicate self-check: ' + start.role + '/' + start.generation)
    assert.deepEqual(ready[0]?.probes, ['socket', 'socket', 'dns', 'tls', 'udp'])
    assert.equal(reports.filter(entry => entry.event === 'exit' && entry.code === 0).length, 1)
    if (start === host) {
      continue
    }
    const parent = launches.find(entry => entry.child === start.launch)
    assert.ok(parent && parent.pid === start.parent)
    assert.ok(expected.some(entry => entry.launch === parent.launch && entry.pid === parent.pid))
    assert.equal(reports.filter(entry => entry.event === 'close').length, 1)
  }
  assert.equal(received, expected.length)
  assert.equal(escaped, 0)
  assert.ok(!events.some(entry => entry.event === 'blocked'), 'outbound attempt')
  assert.ok(!events.some(entry => entry.event === 'platform-lookup'))
}
