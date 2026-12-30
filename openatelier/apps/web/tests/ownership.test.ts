import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { alive, guardClient, signal, waitForEmpty, type Identity } from '@openatelier/backend-core-guard'
import { methods } from '@openatelier/contracts-backend'
import { openApplication } from '../src/application.ts'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { deployment, discard } from './deployment.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-lock-'))
  const { dataRoot, file } = deployment(root, 'claude')
  const home = join(root, 'home')
  mkdirSync(home)
  const saved = { ...process.env }
  const faults = new URL('./faults.ts', import.meta.url).href
  Object.assign(process.env, { HOME: home, OA_DATA_ROOT: dataRoot, NODE_OPTIONS: '--import=' + faults })
  const guards: (Identity & { path: string })[] = []
  t.after(async () => {
    process.env = saved
    for (const guard of guards) {
      if (alive(guard)) await guardClient(guard.path).quit()
      assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
    }
    discard(root)
  })
  async function launch(addresses: string[] = []) {
    const { guard, state } = await openApplication(file, url => addresses.push(url))
    guards.push(guard)
    assert.equal(addresses.length, 1)
    const backend = await guardClient(guard.path).get('backend')
    assert.ok(backend)
    return { guard, state, backend, address: addresses[0]! }
  }
  /** @returns The repair. See faults.ts for the names. */
  function fault(name: string, value = '') {
    const path = join(root, name)
    writeFileSync(path, value)
    return () => rmSync(path)
  }
  async function advanceClock(guard: Identity, ms: number) {
    fault('clock', String(ms))
    // While the backend is down, the original guard reads the clock only to refresh its last awake time.
    await t.waitFor(() => assert.equal(readFileSync(join(root, 'clock-' + guard.pid), 'utf8'), String(ms)), { timeout: 5000 })
  }
  return { launch, dataRoot, file, fault, advanceClock }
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

test('真后台持锁时启动窗口收到目录、进程号和启动时间，释放后再双击能打开', async t => {
  const { file, dataRoot, launch } = fixture(t)
  const owner = await startWeb(file)
  const addresses: string[] = []
  try {
    const lock = join(dataRoot, 'backend.lock')
    const original = readFileSync(lock, 'utf8')
    const { pid, startedAt } = JSON.parse(original)
    assert.equal(pid, process.pid)
    assert.equal(new Date(startedAt).toISOString(), startedAt)
    await assert.rejects(launch(addresses), {
      code: 'oa:launch.failed',
      message: `启动失败：${dataRoot} 已由进程 ${pid} 占用，启动时间 ${startedAt}`,
    })
    assert.deepEqual(addresses, [])
    assert.equal(readFileSync(lock, 'utf8'), original)
    assert.equal((await fetch(owner.origin)).status, 200)
  } finally { await owner.close() }
  const next = await launch(addresses)
  assert.equal(next.state, 'started')
  assert.equal(addresses.length, 1)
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

// The bootstrap page installs its own cookie jar. The login under test must always send its own cookie.
const exchangeLogin = globalThis.fetch

async function signIn(address: string) {
  const { origin, port, hash } = new URL(address)
  const path = origin + '/oa:wire/' + port
  const login = await exchangeLogin(path, { method: 'POST', headers: {
    Connection: 'close', Origin: origin, Authorization: 'Bearer ' + hash.slice('#oa:access='.length),
  } })
  assert.equal(login.status, 204)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  /** @returns The answer to this login, by default where it was issued. */
  async function check(address = origin) {
    const target = new URL(address)
    const response = await exchangeLogin(target.origin + '/oa:wire/' + target.port, { method: 'POST', headers: {
      Connection: 'close', Origin: target.origin, Cookie: cookie.replace(port, target.port),
    } })
    return response.status
  }
  assert.equal(await check(), 204)
  return { origin, port: Number(port), cookie, check }
}

/** Ends the backend and waits for the next one. */
async function restart(t: TestContext, path: string) {
  const guard = guardClient(path)
  const previous = await guard.get('backend')
  assert.ok(previous && signal(previous, 'SIGKILL'))
  await t.waitFor(async () => {
    const current = await guard.get('backend')
    assert.ok(current && current.pid !== previous.pid)
  }, { timeout: 15_000 })
}

test('the guard resumes a browser login after backend death but a new guard clears it', async t => {
  const { launch } = fixture(t)
  const first = await launch()
  const { origin, check } = await signIn(first.address)
  const guard = guardClient(first.guard.path)
  await restart(t, first.guard.path)
  assert.equal(await check(), 204)
  await guard.quit()
  assert.ok(await waitForEmpty(async () => !alive(first.guard), 15_000))
  const fresh = await launch()
  assert.equal(new URL(fresh.address).origin, origin)
  assert.equal(await check(), 401)
})

test('后台停着时端口被别的程序拿过，过了十秒再双击，旧登录不认', async t => {
  const { launch, advanceClock, dataRoot } = fixture(t)
  const first = await launch()
  const { origin, port, cookie, check } = await signIn(first.address)
  const guard = guardClient(first.guard.path)
  // Both claims read the guard clock. Neither may acknowledge the simulated jump before the guard updates its awake time.
  const page = await browser(t)((await launch()).address)
  try { await page.backend[methods.bootstrap]() } finally { page.close() }
  assert.ok(await guard.get('paseo'))
  const records = join(dataRoot, 'run/terminal')
  await t.waitFor(async () => {
    const name = readdirSync(records).find(file => file.endsWith('.json'))
    assert.ok(name)
    const { version, pid } = JSON.parse(readFileSync(join(records, name), 'utf8'))
    assert.equal((await guard.get('terminal:' + version))?.pid, pid)
  }, { timeout: 5000 })
  await restart(t, first.guard.path)
  await restart(t, first.guard.path)
  assert.equal(await check(), 204)
  const last = await guard.get('backend')
  assert.ok(last && signal(last, 'SIGKILL'))
  await t.waitFor(async () => assert.equal(await guard.get('backend'), null), { timeout: 5000 })
  const received: (string | undefined)[] = []
  const stranger = createServer((req, res) => {
    received.push(req.headers.cookie)
    res.writeHead(500).end()
  })
  stranger.listen(port, '127.0.0.1')
  await once(stranger, 'listening')
  assert.equal(await check(), 500)
  assert.deepEqual(received, [cookie])
  await new Promise(resolve => stranger.close(resolve))
  await advanceClock(first.guard, 10_000)
  const next = await launch()
  assert.equal(next.state, 'focused')
  assert.equal(new URL(next.address).origin, origin)
  assert.equal(await check(), 401)
  const renewed = await signIn(next.address)
  await restart(t, first.guard.path)
  assert.equal(await check(), 401)
  assert.equal(await renewed.check(), 204)
})

test('新开时旧登录写不掉就删，后台重起后仍不认旧登录', async t => {
  const { launch, fault } = fixture(t)
  const first = await launch()
  const { check } = await signIn(first.address)
  await guardClient(first.guard.path).quit()
  assert.ok(await waitForEmpty(async () => !alive(first.guard), 15_000))
  const repair = fault('no-write')
  const fresh = await launch()
  assert.equal(new URL(fresh.address).origin, new URL(first.address).origin)
  assert.equal(await check(), 401)
  repair()
  await restart(t, fresh.guard.path)
  // The port went with the file.
  const next = await launch()
  assert.equal(await check(next.address), 401)
})

test('旧登录写不掉也删不掉，后台不起来，窗口收到原因；修好后打开，旧登录仍不认', async t => {
  const { launch, fault, dataRoot } = fixture(t)
  const first = await launch()
  const { check } = await signIn(first.address)
  await guardClient(first.guard.path).quit()
  assert.ok(await waitForEmpty(async () => !alive(first.guard), 15_000))
  const repairs = [fault('no-write'), fault('no-remove')]
  await assert.rejects(launch(), {
    code: 'oa:launch.failed',
    message: `启动失败：${dataRoot} 里的旧登录没法作废：login.json 写不进（ENOSPC），也删不掉（EPERM）。请检查磁盘空间和文件权限，再打开一次`,
  })
  for (const repair of repairs) repair()
  const next = await launch()
  assert.equal(next.state, 'started')
  assert.equal(new URL(next.address).origin, new URL(first.address).origin)
  assert.equal(await check(), 401)
})
