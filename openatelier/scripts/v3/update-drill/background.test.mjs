import assert from 'node:assert/strict'
import test from 'node:test'
import { identity } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { assertRunning, assertNoBackendFailure, waitForBackend, waitForService } from './background.mjs'

const old = { guard: { pid: 2, started: 'first' }, backend: { pid: 3 }, service: { pid: 4, started: 'original' } }
const next = { guard: { pid: 5, started: 'second' }, backend: { pid: 6 }, service: old.service }
const pending = { ...next, backend: null }

test('a transferred lease may precede the new backend, and the same guard has to report it', async () => {
  const samples = [pending, next]
  assert.deepEqual(await waitForBackend(old, () => samples.shift()), { next, pending: true })
  assert.equal(samples.length, 0)
  assert.deepEqual(await waitForBackend(old, () => next), { next, pending: false })
})

test('a backend missing forever is a failure', async () => {
  await assert.rejects(waitForBackend(old, () => pending, 1), /Deadline exceeded/)
})

for (const [reason, invalid] of Object.entries({
  'old guard': { guard: old.guard },
  'old backend': { backend: old.backend },
  'replacement guard': { guard: { ...next.guard, started: 'other' } },
  'different service': { service: { ...old.service, started: 'restarted' } },
  'missing service': { service: null },
})) {
  test('an invalid ' + reason + ' is never retried into a success', async () => {
    const samples = [pending, { ...next, ...invalid }, next]
    await assert.rejects(waitForBackend(old, () => samples.shift()), { code: 'ERR_ASSERTION' })
    assert.equal(samples.length, 1)
  })
}

test('startup errors and unplanned exits cannot be hidden by a healthy retry', async () => {
  for (const message of ['backend 启动失败', 'backend 意外退出', '后台重启失败', '后台一分钟内意外退出']) {
    assert.throws(() => assertNoBackendFailure(message), /Backend failed/)
  }
  assertNoBackendFailure('')
  let attempts = 0
  await assert.rejects(waitForBackend(old, () => {
    if (++attempts === 1) throw new Error('connection lost')
    return next
  }), /connection lost/)
  assert.equal(attempts, 1)
})

test('a lost guard, exited backend or stopped CLI fails on the first non-live identity', async () => {
  const current = identity(process.pid)
  const exited = { ...current, started: 'previous process' }
  assertRunning(current)
  for (const observed of [[exited], [current, exited], [current, current, exited]]) {
    let count = 0
    await assert.rejects(waitForBackend(old, () => {
      if (++count === 1) return pending
      if (count === 2) assertRunning(...observed)
      return next
    }), { code: 'ERR_ASSERTION' })
    assert.equal(count, 2)
  }
})

const betweenServices = { ...next, service: null }
const replaced = { ...next, service: { pid: 8, started: 'after completion' } }

test('only the service may be absent while the terminal and host stay with the same guard', async () => {
  const samples = [betweenServices, replaced]
  assert.deepEqual(await waitForService(next, () => samples.shift()), replaced)
  assert.equal(samples.length, 0)
  await assert.rejects(waitForService(next, () => betweenServices, 1), /Deadline exceeded/)
  for (const message of ['paseo 启动失败', 'paseo 意外退出']) {
    assert.throws(() => assertNoBackendFailure(message), /Service failed/)
  }
})

for (const [reason, invalid] of Object.entries({
  'new guard': { guard: { ...next.guard, started: 'changed' } },
  'restarted backend': { backend: { ...next.backend, started: 'changed' } },
  'missing backend': { backend: null },
  'old service': { service: old.service },
})) {
  test('a ' + reason + ' during service startup fails immediately', async () => {
    const samples = [betweenServices, { ...replaced, ...invalid }, replaced]
    await assert.rejects(waitForService(next, () => samples.shift()), { code: 'ERR_ASSERTION' })
    assert.equal(samples.length, 1)
  })
}
