import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { launchMode } from '../src/clock.ts'
import { signal } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { history } from './trace.ts'

async function clocked(t: TestContext) {
  const app = await suite(t)
  const { root } = app.config
  const modes = (event = 'ready') => app.events().filter(row => row.name === 'backend' && row.event === event).map(row => row.mode)
  const advance = (ms: number) => writeFileSync(join(root, 'clock'), String(ms))
  function hold(event: string) {
    const path = join(root, event + '.hold')
    writeFileSync(path, '')
    return () => rmSync(path)
  }
  async function crash() {
    for (let n = 1; n <= 3; n++) {
      const backend = await until(() => app.client.get('backend'))
      assert.ok(signal(backend, 'SIGKILL'))
      await until(async () => (await app.client.get('backend'))?.pid !== backend.pid)
    }
    assert.equal(await app.client.get('backend'), null)
  }
  return { ...app, modes, advance, hold, crash }
}

test('后台离开正好十秒仍算接着，多一点就算新开，没有过后台也算新开', () => {
  assert.equal(launchMode(5, 10_005), 'resume')
  assert.equal(launchMode(5, 10_005.001), 'fresh')
  assert.equal(launchMode(null, 0), 'fresh')
})

test('连崩三次停手，十秒内再双击算接着', async (t) => {
  const app = await clocked(t)
  await app.crash()
  await app.launch()
  assert.deepEqual(app.modes(), ['fresh', 'resume', 'resume', 'resume'])
})

test('连崩三次停手，过了十秒再双击算新开', async (t) => {
  const app = await clocked(t)
  await app.crash()
  app.advance(10_000)
  await app.launch()
  assert.deepEqual(app.modes(), ['fresh', 'resume', 'resume', 'fresh'])
})

test('重起得早、起得慢，起好时已过十秒的也算新开', async (t) => {
  const app = await clocked(t)
  const release = app.hold('backend-start')
  assert.ok(signal(app.backend, 'SIGKILL'))
  await until(() => history(app.config.root).some(row => row.event === 'backend-start'))
  app.advance(10_000)
  release()
  await until(() => app.client.get('backend'))
  assert.deepEqual(app.modes('start'), ['fresh', 'resume'])
  assert.deepEqual(app.modes(), ['fresh', 'fresh'])
})

test('换新版从旧后台停下时算起，十秒内接着，超过算新开', async (t) => {
  const app = await clocked(t)
  await app.launch({ ...app.config, version: 'b' })
  assert.deepEqual(app.modes(), ['fresh', 'resume'])
  const offers = () => history(app.config.root).filter(row => row.event === 'after-open').length
  const before = offers()
  const release = app.hold('after-open')
  const updating = app.launch({ ...app.config, version: 'c' })
  // The old backend is gone, but the new guard has not taken over yet.
  await until(() => offers() > before)
  app.advance(10_000)
  release()
  await updating
  assert.deepEqual(app.modes(), ['fresh', 'resume', 'fresh'])
})

test('重起失败过，下一次不再接着', async (t) => {
  const app = await clocked(t)
  const fail = join(app.config.root, 'fail')
  writeFileSync(fail, '')
  await until(async () => {
    const backend = await app.client.get('backend')
    return backend && signal(backend, 'SIGKILL')
  })
  await until(() => app.modes('start').length === 3)
  rmSync(fail)
  await app.launch()
  assert.equal(app.modes().at(-1), 'fresh')
})

/** The guard is stopped while its backend goes away, for longer than its own clock ticks. */
async function sleepThroughExit(app: Awaited<ReturnType<typeof clocked>>, ms: number) {
  await delay(1100)
  assert.ok(signal(app.guard, 'SIGSTOP'))
  try {
    assert.ok(signal(app.backend, 'SIGKILL'))
    await delay(1200)
    app.advance(ms)
  } finally { signal(app.guard, 'SIGCONT') }
  await until(() => app.modes().length === 2)
}

test('看守停住时后台离开，停过的时间也算，超过十秒算新开', async (t) => {
  const app = await clocked(t)
  await sleepThroughExit(app, 10_000)
  assert.deepEqual(app.modes(), ['fresh', 'fresh'])
})

test('看守停住一小会儿，十秒内重起的仍算接着', async (t) => {
  const app = await clocked(t)
  await sleepThroughExit(app, 0)
  assert.deepEqual(app.modes(), ['fresh', 'resume'])
})

test('主动停后台，从叫它停时算起，收尾花的时间也算', async (t) => {
  const app = await clocked(t)
  const release = app.hold('backend-stop')
  const updating = app.launch({ ...app.config, version: 'b' })
  await until(() => history(app.config.root).some(row => row.event === 'backend-stop'))
  app.advance(10_000)
  release()
  await updating
  assert.deepEqual(app.modes(), ['fresh', 'fresh'])
})
