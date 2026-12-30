import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Channel, endpoint, listen } from '../src/channel.ts'
import { alive, signal } from '../src/index.ts'
import { Ownership } from '../src/ownership.ts'
import { suite, temporary, until } from './helpers.ts'
import { history, now } from './trace.ts'

/** The host process holds a shell and stops answering, as a terminal process does after SIGSTOP. */
async function suspended(t: TestContext) {
  const app = await suite(t)
  const shell = app.events().find(row => row.shell)!.shell!
  const resume = () => signal(app.host, 'SIGCONT')
  assert.ok(signal(app.host, 'SIGSTOP'))
  t.after(resume)
  async function update(version: string) {
    // Resuming lets a blocked change finish, so that a failure does not leave its processes behind.
    const timer = setTimeout(resume, 20_000)
    const start = now()
    const opened = await app.launch({ ...app.config, version })
    clearTimeout(timer)
    assert.equal(opened.state, 'updated')
    assert.ok(now() - start < 15_000, '换版被不答话的进程拖住')
    assert.ok(alive(app.host) && alive(shell))
    return opened
  }
  async function works(client: typeof app.client) {
    resume()
    assert.deepEqual(await until(() => client.get('host')), app.host)
    await delay(500)
    assert.ok(alive(app.host) && alive(shell))
    assert.deepEqual(await client.get('service'), app.service)
    assert.equal(app.events().filter(row => row.event === 'stop' && row.name === 'host').length, 0)
  }
  return { ...app, shell, update, works }
}

test('终端进程不答话时照常换版，恢复后归新看守，里面的程序不断', async (t) => {
  const app = await suspended(t)
  const { client, guard } = await app.update('b')
  await until(() => !alive(app.guard))
  await app.works(client)
  await client.quit()
  await until(app.empty)
  assert.ok(!alive(guard))
})

test('不答话期间连换两版，恢复后只认最后一个看守', async (t) => {
  const app = await suspended(t)
  await app.update('b')
  const { client } = await app.update('c')
  await app.works(client)
})

test('不答话时候选在提交前被杀，旧看守接回，恢复后照常用', async (t) => {
  const app = await suspended(t)
  const hold = join(app.config.root, 'before-commit.hold')
  writeFileSync(hold, '')
  const opening = assert.rejects(app.launch({ ...app.config, version: 'b' }))
  const candidate = await until(() => history(app.config.root).find(row => row.event === 'before-commit'), 15_000)
  assert.ok(signal(candidate, 'SIGKILL'))
  await opening
  rmSync(hold)
  await until(() => app.client.get('backend'), 15_000)
  await app.works(app.client)
})

test('不答话时退出软件，到点强制结束', async (t) => {
  const app = await suspended(t)
  const { client } = await app.update('b')
  await client.quit()
  await until(() => !alive(app.host), 7000)
})

for (const mode of ['被停住', '收尾卡住']) {
  for (const ownsDescendants of [true, false]) {
    test(`${mode}的进程到点强制结束，${ownsDescendants ? '它起的程序一起结束' : '没说归它的程序不动'}`, async (t) => {
      const app = await suite(t)
      const program = { ...app.spec('family'), ownsDescendants }
      const owner = await app.client.start('family', program)
      const child = app.events().find(row => row.name === 'family')!.shell!
      if (mode === '被停住') assert.ok(signal(owner, 'SIGSTOP'))
      else writeFileSync(join(app.config.root, 'family-stop.hold'), '')
      try {
        // The next guard has only heard of this program from the previous one.
        const { client } = await app.launch({ ...app.config, version: 'b' })
        const start = now()
        await client.stop('family')
        assert.ok(now() - start < 7000)
        assert.ok(!alive(owner))
        assert.equal(alive(child), !ownsDescendants)
      } finally { signal(child, 'SIGKILL') }
    })
  }
}

test('看守没了、收尾又卡住，外壳自己数到点，它起的程序一起结束', async (t) => {
  const app = await suite(t)
  const owner = await app.client.start('family', { ...app.spec('family'), ownsDescendants: true })
  const child = app.events().find(row => row.name === 'family')!.shell!
  writeFileSync(join(app.config.root, 'family-stop.hold'), '')
  assert.ok(signal(app.guard, 'SIGKILL'))
  try {
    await until(() => !alive(owner), 7000)
    assert.ok(!alive(child))
  } finally { signal(child, 'SIGKILL') }
})

test('早先看守的接手请求迟到，不能顶掉后来的看守', async (t) => {
  const { root } = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'run/guard'), { recursive: true })
  const path = endpoint(root)
  let finished = false
  const owner = new Ownership(() => { finished = true }, 200, 200)
  const server = await listen(path, socket => owner.accept(socket))
  t.after(() => { server.close() })
  const later = new Channel(path)
  const earlier = new Channel(path)
  t.after(() => { later.close(); earlier.close() })
  await later.request({ type: 'claim', at: 2 })
  await later.request({ type: 'settled' })
  await assert.rejects(earlier.request({ type: 'claim', at: 1 }), /看守已经更换/)
  await assert.rejects(earlier.request({ type: 'handover' }), /看守已经更换/)
  earlier.close()
  await delay(500)
  assert.equal(finished, false)
  later.close()
  await until(() => finished)
})
