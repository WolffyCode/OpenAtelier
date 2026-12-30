/** The processes behind the window, as the guard registers them. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, guardClient } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { until } from './proof.mjs'

/** A guard that leaves removes its own entry and keeps the empty directory. */
function registered(root) {
  const directory = join(root, 'data/run/guard/current')
  if (!existsSync(directory)) return
  const [name, ...others] = readdirSync(directory)
  assert.equal(others.length, 0)
  return name && JSON.parse(readFileSync(join(directory, name), 'utf8'))
}

export function assertRunning(...processes) {
  for (const child of processes) assert.ok(child && alive(child))
}

async function snapshot(root) {
  const { pid, started, path } = registered(root)
  const guard = { pid, started }
  assertRunning(guard)
  const client = guardClient(path)
  const [backend, service] = [await client.get('backend'), await client.get('paseo')]
  if (service !== null) assertRunning(service)
  if (backend !== null) assertRunning(backend)
  return { guard, backend, service }
}

export async function background(root) {
  const current = await snapshot(root)
  assert.ok(current.backend && current.service)
  return current
}

// The lease changes owners before the successor starts its backend. Only a missing backend
// is transient here. Never retry a dead or replaced guard, lost service or failed launch.
export async function waitForBackend(old, read, timeout = 60_000) {
  let guard
  let pending = false
  return until(async () => {
    const next = await read()
    assert.notEqual(next.guard.pid, old.guard.pid)
    guard ??= next.guard
    assert.deepEqual(next.guard, guard)
    assert.deepEqual(next.service, old.service)
    if (next.backend === null) {
      pending = true
      return
    }
    assert.notEqual(next.backend.pid, old.backend.pid)
    return { next, pending }
  }, timeout)
}

// The replacement starts only after the old service has stopped and released its lock.
export async function waitForService(after, read, timeout = 60_000) {
  return until(async () => {
    const current = await read()
    assert.deepEqual(current.guard, after.guard)
    assert.deepEqual(current.backend, after.backend)
    if (current.service === null) return
    assert.notEqual(current.service.pid, after.service.pid)
    return current
  }, timeout)
}

export function assertNoBackendFailure(text) {
  if (/paseo (?:启动失败|意外退出)/.test(text)) throw new Error('Service failed during handover')
  if (/backend (?:启动失败|意外退出)|后台重启失败|后台一分钟内意外退出/.test(text)) {
    throw new Error('Backend failed during handover')
  }
}

/** The old guard and its backend leave. The service that holds the running answer does not. */
export async function handedOver(root, old, { checkOriginal = () => {}, observe = () => {} } = {}) {
  await until(() => {
    checkOriginal()
    assert.ok(alive(old.service))
    return !alive(old.guard) && !alive(old.backend)
  })
  observe('old-processes-exited')
  const log = join(root, 'data/logs/guard.log')
  let waiting = false
  const { next } = await waitForBackend(old, async () => {
    checkOriginal()
    assert.ok(alive(old.service))
    const current = await snapshot(root)
    if (existsSync(log)) assertNoBackendFailure(readFileSync(log, 'utf8'))
    if (current.backend === null && !waiting) {
      waiting = true
      observe('backend-pending')
    }
    return current
  })
  observe('backend-first-ready')
  checkOriginal()
  assert.deepEqual(await background(root), next)
  return next
}

export async function serviceReady(root, after, checkRemaining, observe) {
  const log = join(root, 'data/logs/guard.log')
  let waiting = false
  const next = await waitForService(after, async () => {
    checkRemaining()
    const current = await snapshot(root)
    if (existsSync(log)) assertNoBackendFailure(readFileSync(log, 'utf8'))
    if (current.service === null && !waiting) {
      waiting = true
      observe('service-pending')
    }
    return current
  })
  observe('service-first-ready')
  checkRemaining()
  assert.deepEqual(await background(root), next)
  return next
}

/** After quitting: the registration is empty, the known processes are gone, and nothing else runs from either folder. */
export async function stopped(root, application, known) {
  await until(() => {
    if (registered(root) || known.some(target => alive(target))) return false
    const commands = execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8', maxBuffer: Infinity })
    return !commands.includes(root + '/') && !commands.includes(application + '/')
  })
}
