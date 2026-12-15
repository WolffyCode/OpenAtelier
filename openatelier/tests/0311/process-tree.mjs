/** Collect process creation independently from child reports, including intentionally missing preloads. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./fake-process.mjs', import.meta.url))
const guard = new URL('./guard.mjs', import.meta.url).href
const localhost = '127.0.0.1'

async function listener(context) {
  let hits = 0
  const server = createServer((_request, response) => {
    hits++
    response.writeHead(204).end()
  })
  server.listen(0, localhost)
  await once(server, 'listening')
  context.after(() => server[Symbol.asyncDispose]())
  const { port } = server.address()
  assert.notEqual(port, 6767)
  assert.notEqual(port, 7897)
  return { port, hits: () => hits }
}

/** @param context Node test context owning both servers.
 * @param root Private test directory.
 * @param scenario Failure injection for the second worker or CLI.
 * @returns The per-run journal and independently observed request counts.
 */
export async function network(context, root, scenario) {
  const allowed = await listener(context)
  const bait = await listener(context)
  const settings = {
    run: randomUUID(), scenario, journal: join(root, 'traffic.jsonl'),
    allowed: allowed.port, bait: bait.port,
  }
  return {
    settings,
    read() {
      const events = readFileSync(settings.journal, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      return { events, run: settings.run, received: allowed.hits(), escaped: bait.hits() }
    },
  }
}

/** @param settings Parent probe configuration.
 * @param role Process role expected by its parent.
 * @param generation Supervisor restart generation.
 * @param environment Explicit, sanitized environment at the Host boundary.
 */
export async function runChild(settings, role, generation, environment = process.env) {
  const omit = settings.scenario === 'omit' && role === 'worker' && generation === 2
  const bare = [script]
  const guarded = ['--import', guard, script]
  const args = omit ? bare : guarded
  const env = { ...environment, OA_TEST_NETWORK: JSON.stringify({ ...settings, role, generation }) }
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'ignore', 'inherit'] })
  const closed = once(child, 'close')
  const identity = { run: settings.run, role, generation, pid: child.pid, parent: process.pid }
  function record(event) {
    appendFileSync(settings.journal, JSON.stringify({ ...identity, event, time: Date.now() }) + '\n', { mode: 0o600 })
  }
  child.once('spawn', () => record('spawn'))
  const [code, signal] = await closed
  record('close')
  assert.equal(signal, null)
  assert.equal(code, 0)
}

/** @param evidence Parent and child observations for one run. */
export function verifyTraffic({ events, run, received, escaped }) {
  const starts = events.filter(entry => entry.event === 'spawn')
  assert.ok(starts.length > 0)
  for (const start of starts) {
    const reports = events.filter(entry => entry.run === run && entry.pid === start.pid
      && entry.generation === start.generation && entry.role === start.role)
    const ready = reports.filter(entry => entry.event === 'ready')
    assert.equal(ready.length, 1, 'missing or duplicate self-check: ' + start.role + '/' + start.generation)
    assert.deepEqual(ready[0].probes, ['socket', 'socket', 'dns', 'tls'])
    assert.equal(reports.filter(entry => entry.event === 'exit' && entry.code === 0).length, 1)
    assert.equal(reports.filter(entry => entry.event === 'close').length, 1)
  }
  assert.equal(received, starts.length)
  assert.equal(escaped, 0)
  assert.equal(events.filter(entry => entry.event === 'blocked').length, 0, 'outbound attempt')
  assert.equal(events.filter(entry => entry.event === 'platform-lookup').length, 0)
}
