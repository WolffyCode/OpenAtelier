import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { alive, guardClient, signal, waitForEmpty, type Identity } from '@openatelier/backend-core-guard'
import { methods } from '@openatelier/contracts-backend'
import { openApplication } from '../src/application.ts'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { deployment } from './deployment.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-lock-'))
  const { dataRoot, file } = deployment(root, 'claude')
  const home = join(root, 'home')
  mkdirSync(home)
  const saved = { ...process.env }
  Object.assign(process.env, { HOME: home, OA_DATA_ROOT: dataRoot })
  const guards: (Identity & { path: string })[] = []
  t.after(async () => {
    process.env = saved
    for (const guard of guards) {
      if (alive(guard)) await guardClient(guard.path).quit()
      assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
    }
    rmSync(root, { recursive: true })
  })
  async function launch() {
    const addresses: string[] = []
    const { guard, state } = await openApplication(file, url => addresses.push(url))
    guards.push(guard)
    assert.equal(addresses.length, 1)
    const backend = await guardClient(guard.path).get('backend')
    assert.ok(backend)
    return { guard, state, backend, address: addresses[0]! }
  }
  return { launch, dataRoot, file }
}

test('a fresh guard waits for the previous backend to finish after guard loss', async t => {
  const { launch } = fixture(t)
  const connect = browser(t)
  const old = await launch()
  const original = await connect(old.address)
  const summary = await original.backend[methods.bootstrap]()
  original.close()
  assert.ok(signal(old.backend, 'SIGSTOP'))
  try {
    assert.ok(signal(old.guard, 'SIGKILL'))
    assert.ok(await waitForEmpty(async () => !alive(old.guard), 5000))
    const start = performance.now()
    const resume = setTimeout(() => signal(old.backend, 'SIGCONT'), 4000)
    try {
      const next = await launch()
      assert.equal(next.state, 'started')
      assert.notEqual(next.guard.pid, old.guard.pid)
      assert.notEqual(next.backend.pid, old.backend.pid)
      assert.ok(performance.now() - start >= 3990)
      const page = await connect(next.address)
      try {
        assert.deepEqual(await page.backend[methods.bootstrap](), summary)
        assert.deepEqual((await page.backend[methods.history]()).entries, [])
      } finally { page.close() }
    } finally { clearTimeout(resume) }
  } finally {
    if (alive(old.backend)) signal(old.backend, 'SIGCONT')
    assert.ok(await waitForEmpty(async () => !alive(old.backend), 15_000))
  }
})

test('only guarded starts wait ten seconds and both report the exact conflicting owner', async t => {
  const { file, dataRoot, launch } = fixture(t)
  const { guard, backend } = await launch()
  const lock = join(dataRoot, 'backend.lock')
  const original = readFileSync(lock, 'utf8')
  const { pid, startedAt } = JSON.parse(original)
  assert.equal(pid, backend.pid)
  const message = `${dataRoot} 已由进程 ${pid} 占用，启动时间 ${startedAt}`
  const conflict = { code: 'oa:error.conflict', message }
  const direct = performance.now()
  await assert.rejects(startWeb(file), conflict)
  assert.ok(performance.now() - direct < 1000)
  const guarded = performance.now()
  await assert.rejects(startWeb(file, { guard: guard.path }), conflict)
  const elapsed = performance.now() - guarded
  assert.ok(elapsed >= 9990 && elapsed < 11_000)
  assert.equal(readFileSync(lock, 'utf8'), original)
})

test('the guard can replace a killed backend on the first try', async t => {
  const { dataRoot, launch } = fixture(t)
  const original = await launch()
  const guard = guardClient(original.guard.path)
  const connect = browser(t)
  const first = await connect(original.address)
  const summary = await first.backend[methods.bootstrap]()
  first.close()
  assert.ok(signal(original.backend, 'SIGKILL'))
  await t.waitFor(async () => {
    const current = await guard.get('backend')
    assert.ok(current && current.pid !== original.backend.pid)
  }, { timeout: 15_000 })
  const next = await launch()
  assert.equal(next.state, 'focused')
  assert.deepEqual(next.guard, original.guard)
  const page = await connect(next.address)
  try {
    assert.deepEqual(await page.backend[methods.bootstrap](), summary)
    const log = readFileSync(join(dataRoot, 'logs', 'guard.log'), 'utf8')
    assert.equal(log.match(/backend 意外退出：.*SIGKILL/g)?.length, 1)
    assert.doesNotMatch(log, /后台重启失败|backend 启动失败/)
  } finally { page.close() }
})
