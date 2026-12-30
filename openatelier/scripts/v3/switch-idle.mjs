/** Use a private persistent TMPDIR for both switch-pack.mjs --prepare-idle and this run from its printed directory. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, identity, signal } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { readEndpoints } from '../../../packages/oa/backend-core/terminal/lib/host/records.js'
import { Connection } from '../../../packages/oa/backend-core/terminal/lib/link/connection.js'
import { solarizedDark, terminalHistory } from '../../../packages/oa/contracts/backend/lib/index.js'
import { application, swap, until } from './switch-fixture.mjs'
import { count, visit } from './switch-page.mjs'
import { conversation } from './switch-round.mjs'

const now = () => Number(process.hrtime.bigint()) / 1e6

/** The terminal and the Paseo service count for themselves, each from when it was left alone. */
async function expires(app, workers, others, ms) {
  const last = Math.max(...workers.map(({ since }) => since))
  await delay(Math.max(0, Math.min(...workers.map(({ since }) => since)) + ms - now() - 500))
  assert.ok([...workers.map(({ target }) => target), ...others].every(target => alive(target)), '未等满期限就收尾')
  for (const { target, since } of workers) {
    const ended = await until('期限后进程退出', () => app.history().find(row =>
      row.pid === target.pid && row.started === target.started && row.event === 'exit'), last - since + 6000)
    const elapsed = ended.at - since
    assert.ok(elapsed >= ms && elapsed <= ms + 5000, '退出间隔 ' + elapsed)
  }
  await app.empty(5000)
}

test('新看守已接上但尚未提交，新旧都被杀，原终端等满六十秒再收尾', async t => {
  const app = application(t, { trace: true })
  const { begin } = conversation(app)
  const first = await app.launch('started')
  const { page } = await visit(app, first)
  const counter = await count(app, page)
  const { daemon, cli } = await begin()
  await page.close()
  app.hold('before-commit')
  swap()
  const opening = assert.rejects(app.launch('updated'), { code: 'oa:launch.failed' })
  const next = await until('新看守提交前', () => app.history().find(row => row.event === 'before-commit'))
  assert.notEqual(next.pid, first.guard.pid)
  assert.ok(app.history().some(row => row.pid === next.pid && row.event === 'after-claim-1'))
  assert.ok(!alive(first.backend) && alive(daemon) && alive(cli))
  assert.ok(signal(first.guard, 'SIGKILL'))
  await until('旧看守断开', () => !alive(first.guard))
  const since = now()
  assert.ok(signal(next, 'SIGKILL'))
  await opening
  await counter.advances(counter.current())
  const workers = [counter.host, daemon].map(target => ({ target, since }))
  await expires(app, workers, [counter.shell], 60_000)
})

test('初次启动终端和 paseo 都还没被看守接上，看守被杀，各等满十秒再收尾', async t => {
  const app = application(t, { trace: true })
  for (const claim of [2, 3]) app.hold('before-claim-' + claim)
  const first = await app.launch('started')
  const host = await until('终端登记', () => app.hosts()[0])
  const wrappers = () => app.history().filter(row => row.event === 'worker.js' && row.pid !== first.backend.pid)
  const born = await until('两个外壳都起来', () => wrappers().length === 2 && wrappers())
  assert.ok(born.some(row => row.pid === host.pid))
  // The backend is still waiting for start(). Use its real link to exercise a shell before the first claim.
  const [endpoint] = await readEndpoints(app.dataRoot)
  const errors = []
  const link = new Connection(endpoint, ['early'], solarizedDark, () => {}, error => errors.push(error))
  try {
    const created = await link.request({ type: 'create', full: false, options: {
      id: 'early', cwd: app.home, shell: '/bin/zsh', title: '', cols: 80, rows: 24,
      history: terminalHistory, notice: null, env: { HOME: app.home, PATH: '/usr/bin:/bin' },
    } })
    assert.equal(created.state, 'running')
  } finally { link.dispose() }
  assert.deepEqual(errors, [])
  const shell = identity(app.hosts()[0].shells[0].pid)
  await until('两次接手都压着', () => app.history().some(row => row.pid === first.guard.pid && row.event === 'before-claim-3'))
  assert.ok(!app.history().some(row => row.event === 'after-claim-2' || row.event === 'after-claim-3'))
  assert.ok(signal(first.guard, 'SIGKILL'))
  await until('后台结束', () => !alive(first.backend), 5000)
  await expires(app, born.map(row => ({ target: { pid: row.pid, started: row.started }, since: row.at })), [shell], 10_000)
})
