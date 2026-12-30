import assert from 'node:assert/strict'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, identity, processes, signal, waitForEmpty, type Identity } from '@openatelier/backend-core-guard'
import { methods, type Backend, type Edit, type TerminalDown, type TerminalInfo, type TerminalUp } from '@openatelier/contracts-backend'
import { openApplication } from '../src/application.ts'
import { browser } from './browser.ts'
import { deployment, discard } from './deployment.ts'

type Connection = Awaited<ReturnType<ReturnType<typeof browser>>>

async function until<T>(read: () => T | Promise<T>, timeout = 10_000) {
  const end = performance.now() + timeout
  do {
    const value = await read()
    if (value) return value as NonNullable<T>
    await delay(20)
  } while (performance.now() < end)
  throw new Error('等待状态变化超时')
}

function family(leader: Identity) {
  const rows = [...processes().values()]
  const members: Identity[] = [leader]
  for (const { pid } of members) members.push(...rows.filter(row => row.parent === pid))
  return members
}

async function application(t: TestContext, startup = '') {
  const root = realpathSync(mkdtempSync('/tmp/oa-app-'))
  const { dataRoot, file, settings } = deployment(root, 'claude')
  const home = join(root, 'home')
  mkdirSync(home)
  writeFileSync(join(home, '.zshrc'), 'PROMPT="READY> "\nunset HISTFILE\n' + startup)
  const saved = { ...process.env }
  Object.assign(process.env, { HOME: home, OA_DATA_ROOT: dataRoot })
  const guards = new Map<number, Identity & { path: string }>()
  const addresses: string[] = []
  async function open() {
    const opened = await openApplication(file, address => addresses.push(address))
    guards.set(opened.guard.pid, opened.guard)
    return { ...opened, address: addresses.at(-1)! }
  }
  t.after(async () => {
    process.env = saved
    for (const guard of guards.values()) {
      if (alive(guard)) await guardClient(guard.path).quit()
      assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
    }
    discard(root)
  })
  const connect = browser(t)
  async function signIn(address: string) {
    const page = await connect(address)
    await until(async () => (await page.backend[methods.bootstrap]()).status === 'oa:ready')
    return page
  }
  return { home, dataRoot, file, open, addresses, connect, signIn, folder: settings.workspacePath }
}

function roster({ plugins }: Connection) {
  let latest: TerminalInfo[] | null | undefined
  const stream = plugins.subscribe('oa:terminal.changes')
  const received: (typeof latest)[] = []
  void (async () => {
    for await (const value of stream) received.push(latest = value as unknown as TerminalInfo[] | null)
  })().catch(() => { latest = undefined })
  return { received, find: (id: string) => latest?.find(item => item.id === id), get latest() { return latest }, stop: () => stream.release() }
}

async function view({ plugins }: Connection, id: string) {
  const port = plugins.connect('oa:terminal.attach', { id })
  let text = ''
  const ended = (async () => {
    for await (const value of port) {
      const frame = value as unknown as TerminalDown
      if (frame.type === 'size') continue
      text += frame.text
      try { port.send({ type: 'processed', sequence: frame.sequence }) } catch {
        // The stream has already ended behind this frame. Its reason comes with the next step.
      }
    }
  })().then(() => null, (error: { code: string }) => error.code)
  await port.opened.catch(() => {})
  return {
    ended,
    see: (pattern: RegExp) => until(() => pattern.exec(text)),
    send: (message: TerminalUp | { type: string }) => port.send(message as never),
    type: (line: string) => port.send({ type: 'text', text: line + '\r' }),
    close: () => port.release(),
  }
}

const size = { cols: 80, rows: 24 }
const terminal = (id: string) => ({ id, cwd: '', shell: '', title: '', ...size })
async function snapshot(backend: Backend) {
  const stream = backend[methods.readLayout]()
  const { value, done } = await stream[Symbol.asyncIterator]().next()
  await stream.release()
  assert.equal(done, false)
  return value
}

async function setTabs(backend: Backend, sequence: number, ...ids: string[]) {
  const value = await snapshot(backend)
  const { records, hostId } = value
  const canvasId = records.find(row => row.type === 'canvas')!.id
  const edits: Edit[] = [{ id: 'card', add: { type: 'card', canvasId, rect: { x: 0, y: 0, w: 800, h: 600 } } }]
  for (const row of records) if (row.type === 'tab' && !ids.includes(row.id)) edits.push({ id: row.id, drop: true })
  ids.forEach((id, order) => edits.push({
    id, add: { type: 'tab', kind: 'oa:terminal', cardId: 'card', order, hostId, state: { cwd: '/' } },
  }))
  assert.deepEqual(await backend[methods.editLayout]({ pageId: 'page', sequence, baseRevision: value.revision, edits }), { revision: sequence })
}

test('双击打开、再双击还是那一份，终端能用，坏输入只断一条，退出一个不剩也不动画布', async (t) => {
  const app = await application(t)
  const first = await app.open()
  assert.equal(first.state, 'started')
  const again = await app.open()
  assert.equal(again.state, 'focused')
  assert.deepEqual(again.guard, first.guard)
  assert.notEqual(again.address, first.address)
  assert.equal(new URL(again.address).origin, new URL(first.address).origin)

  const page = await app.signIn(again.address)
  const list = roster(page)
  await until(() => list.latest)
  assert.deepEqual(list.latest, [])
  await setTabs(page.backend, 1, 'one', 'two')
  const { plugins } = page
  const created = await plugins.invoke('oa:terminal.create', terminal('one')) as unknown as TerminalInfo
  assert.equal(created.cwd, app.home)
  await plugins.invoke('oa:terminal.create', { ...terminal('two'), cwd: '/usr', shell: '/bin/zsh', title: '自定' })
  const one = await view(page, 'one')
  const two = await view(page, 'two')
  one.type('print -r -- "one:$$:$PWD:$TERM_PROGRAM"')
  const [, pid] = await one.see(/one:(\d+):\S+\/home:iTerm\.app/)
  assert.equal(((await plugins.invoke('oa:terminal.create', terminal('one'))) as unknown as TerminalInfo).startedAt, created.startedAt)

  two.send({ type: 'unknown' })
  assert.equal(await two.ended, 'oa:error.invalid')
  const reopened = await view(page, 'two')
  reopened.type('print -r -- two:$PWD:$((40 + 2))')
  await reopened.see(/two:\/usr:42/)
  assert.equal(list.find('two')?.title, '自定')
  await assert.rejects(plugins.invoke('oa:terminal.create', { ...terminal('bad'), cols: 0 }), { code: 'oa:error.invalid' })
  assert.equal(await (await view(page, 'absent')).ended, 'oa:error.not-found')

  await plugins.invoke('oa:terminal.rename', { id: 'two', title: '' })
  await until(() => list.find('two')?.title === 'usr')
  await assert.rejects(plugins.invoke('oa:terminal.rename', { id: 'absent', title: '' }), { code: 'oa:error.not-found' })

  one.type('nohup sleep 100 & sleep 200')
  await until(() => list.find('one')?.program === 'nohup sleep 100 & sleep 200')
  const interrupted = await plugins.invoke('oa:app.interrupted', {}) as unknown as { terminals: TerminalInfo[]; conversations: unknown }
  assert.deepEqual(interrupted.terminals.map(item => item.id), ['one', 'two'])
  assert.deepEqual(interrupted.conversations, [])

  const everyone = family(first.guard)
  assert.ok(everyone.some(member => member.pid === Number(pid)) && everyone.length >= 8)
  const secrets = app.addresses.map(address => new URL(address).hash.split('=')[1]!)
  const saved = readFileSync(join(app.dataRoot, 'layout', 'canvas.json'), 'utf8')
  const beforeQuit = list.received.length
  await plugins.invoke('oa:app.quit', {})
  assert.equal(await one.ended, 'oa:error.unavailable')
  assert.ok(await waitForEmpty(async () => {
    const table = processes()
    return !everyone.some(member => alive(member, table))
  }, 12_000))
  assert.equal(readFileSync(join(app.dataRoot, 'layout', 'canvas.json'), 'utf8'), saved)
  // An empty list would tell the page that every terminal is gone.
  assert.ok(list.received.slice(beforeQuit).every(items => items?.length !== 0))
  const logs = join(app.dataRoot, 'logs')
  for (const name of existsSync(logs) ? readdirSync(logs) : []) {
    const text = readFileSync(join(logs, name), 'utf8')
    assert.ok(secrets.every(secret => !text.includes(secret)))
  }
})

test('登录环境慢时网页先开，终端自己等；关掉页签八秒后结束，撤销回来还是原来那个', async (t) => {
  const app = await application(t, '[[ -e ~/logged-in ]] || sleep 5\ntouch ~/logged-in\nexport LOGIN_DONE=yes\n')
  const loggedIn = join(app.home, 'logged-in')
  const { address } = await app.open()
  // Conversations wait for the login. The page and the canvas do not.
  const page = await app.connect(address)
  const list = roster(page)
  await until(() => list.latest)
  assert.ok(!existsSync(loggedIn))
  const { backend, plugins } = page
  await setTabs(backend, 1, 'one')
  await plugins.invoke('oa:terminal.create', terminal('one'))
  assert.ok(existsSync(loggedIn))
  const one = await view(page, 'one')
  one.type('print -r -- "pid:$$:$LOGIN_DONE"')
  const shell = identity(Number((await one.see(/pid:(\d+):yes/))[1]))
  await setTabs(backend, 2, 'other')
  await until(() => list.latest?.length === 0)
  await delay(1000)
  await setTabs(backend, 3, 'one')
  await until(() => list.find('one'))
  assert.ok(alive(shell))
  await setTabs(backend, 4, 'other')
  await delay(6500)
  assert.ok(alive(shell))
  await until(() => !alive(shell), 5000)
})

test('终端进程被强杀：先说不知道，再给空名册；重开时印一次原因，下一次不印', async (t) => {
  const app = await application(t)
  const page = await app.signIn((await app.open()).address)
  const { plugins, backend } = page
  const list = roster(page)
  await until(() => list.latest)
  await setTabs(backend, 1, 'one')
  await plugins.invoke('oa:terminal.create', terminal('one'))
  const one = await view(page, 'one')
  one.type('print -r -- "pid:$$"')
  const shell = processes().get(Number((await one.see(/pid:(\d+)/))[1]))!
  await until(() => list.find('one')?.program === null)
  const beforeCrash = list.received.length
  assert.ok(signal(processes().get(shell.parent)!, 'SIGKILL'))
  assert.equal(await one.ended, 'oa:error.unavailable')
  await until(() => list.latest?.length === 0)
  assert.deepEqual(list.received.slice(beforeCrash).filter(items => !items?.length), [null, []])
  assert.ok(!alive(shell))

  await plugins.invoke('oa:terminal.create', terminal('one'))
  const reopened = await view(page, 'one')
  await reopened.see(/^[^\n]*终端进程意外退出，原来的程序没了/)
  reopened.type('exit')
  assert.equal(await reopened.ended, null)
  await setTabs(backend, 2, 'other')
  await until(() => list.latest?.length === 0)
  await plugins.invoke('oa:terminal.create', terminal('one'))
  const third = await view(page, 'one')
  third.type('print -r -- third-$((40 + 2))')
  const [output] = await third.see(/^[\s\S]*third-42/)
  assert.doesNotMatch(output, /意外退出/)
})

test('登录配置写坏了：终端留着，画面里说明原因，后台日志记一行，不带密钥、登录地址和配置里的内容', async (t) => {
  const app = await application(t, 'print -u2 SECRET-IN-STARTUP\nexit 3\n')
  process.env.EXAMPLE_API_KEY = 'SECRET-IN-ENVIRONMENT'
  const { address } = await app.open()
  const page = await app.signIn(address)
  const list = roster(page)
  await until(() => list.latest)
  await page.plugins.invoke('oa:terminal.create', terminal('one'))
  await until(() => list.find('one')?.state === 'failed')
  const one = await view(page, 'one')
  await one.see(/SECRET-IN-STARTUP[\s\S]*启动后不到 3 秒就退出了（退出码 3）/)
  assert.equal(await one.ended, 'oa:error.unavailable')
  const log = readFileSync(join(app.dataRoot, 'logs', 'backend.log'), 'utf8')
  assert.match(log, /^\d{4}-\S+Z OpenAtelier: 无法读取登录环境/m)
  assert.ok(!log.includes('SECRET') && !log.includes('synthetic-') && !log.includes(new URL(address).hash.split('=')[1]!))
})

test('终端文件准备失败只影响终端，画布可保存、对话可读，文件恢复后自动接通', async (t) => {
  const app = await application(t)
  const blocked = join(app.home, 'blocked')
  const preload = join(app.home, 'unavailable.mjs')
  writeFileSync(blocked, '')
  writeFileSync(preload, `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    const read = fs.readFileSync
    fs.readFileSync = (file, ...args) => {
      if (String(file).endsWith('/terminal-app.sha256') && fs.existsSync(${JSON.stringify(blocked)})) {
        throw Object.assign(new Error('terminal runtime unavailable'), { code: 'EIO' })
      }
      return read(file, ...args)
    }
    syncBuiltinESMExports()
  `)
  process.env.NODE_OPTIONS = '--import=' + preload
  const page = await app.signIn((await app.open()).address)
  const list = roster(page)
  await until(() => list.latest === null)
  const unavailable = { code: 'oa:error.unavailable' }
  await assert.rejects(page.plugins.invoke('oa:terminal.create', terminal('one')), unavailable)
  await assert.rejects(page.plugins.invoke('oa:terminal.rename', { id: 'one', title: 'test' }), unavailable)
  assert.equal(await (await view(page, 'one')).ended, unavailable.code)
  await setTabs(page.backend, 1, 'one')
  const saved = page.backend[methods.readLayout]()
  const snapshot = await saved[Symbol.asyncIterator]().next()
  await saved.release()
  assert.equal(snapshot.done, false)
  assert.equal(snapshot.value.revision, 1)
  assert.deepEqual(snapshot.value.records.filter(row => row.type === 'tab').map(row => row.id), ['one'])
  assert.deepEqual((await page.backend[methods.history]()).entries, [])
  assert.match(readFileSync(join(app.dataRoot, 'logs', 'backend.log'), 'utf8'), /终端.*terminal runtime unavailable/)
  assert.ok(list.received.every(value => value === null))
  rmSync(blocked)
  await until(() => list.latest)
  await page.plugins.invoke('oa:terminal.create', terminal('one'))
  await until(() => list.find('one')?.state === 'running')
})

test('起不来时说出原因，不留看守', async (t) => {
  const app = await application(t)
  writeFileSync(app.file, '{')
  await assert.rejects(app.open(), /oa:error\.invalid/)
  assert.deepEqual(app.addresses, [])
  const guards = join(app.dataRoot, 'run', 'guard')
  await until(() => readdirSync(guards).every(name => name === 'current') && readdirSync(join(guards, 'current')).length === 0)
})

test('只有成功新开的终端才把实际目录推到两个窗口的最前面', { timeout: 30_000 }, async t => {
  const app = await application(t)
  const left = await app.signIn((await app.open()).address)
  const right = await app.signIn((await app.open()).address)
  const list = roster(left)
  await until(() => list.latest)
  const streams = [left, right].map(page => page.plugins.subscribe('oa:terminal.directories'))
  const readers = streams.map(stream => stream[Symbol.asyncIterator]())
  async function both(paths: string[]) {
    for (const reader of readers) assert.deepEqual(await reader.next(), { done: false, value: { home: app.home, paths } })
  }
  const folder = join(app.home, '新项目')
  mkdirSync(folder)
  try {
    await both([])
    await setTabs(left.backend, 1, 'home', 'project', 'missing', 'another')
    const create = (id: string, cwd = '') => left.plugins.invoke('oa:terminal.create', { ...terminal(id), cwd })
    await create('home')
    await both([app.home])
    await create('project', folder)
    await both([folder, app.home])
    await create('home', folder)
    const failed = await create('missing', join(app.home, 'missing')) as unknown as TerminalInfo
    assert.equal(failed.state, 'failed')
    const saved = JSON.parse(readFileSync(join(app.dataRoot, 'preferences.json'), 'utf8'))
    assert.deepEqual(saved.data.records.terminalDirectories, [folder, app.home])
    await create('another', app.home)
    await both([app.home, folder])
    rmSync(folder, { recursive: true })
    await both([app.home])
  } finally { await Promise.all(streams.map(stream => stream.release())) }
})

test('移走默认文件夹后重开，画布可读写、新终端在主目录，放回文件夹后原连接即可使用', async t => {
  const app = await application(t)
  const initial = await app.open()
  const before = await app.signIn(initial.address)
  const workspace = (await before.backend[methods.bootstrap]()).workspace
  assert.ok(workspace)
  await setTabs(before.backend, 1, 'terminal')
  const saved = await snapshot(before.backend)
  assert.equal(saved.revision, 1)
  assert.deepEqual(saved.records.filter(row => row.type === 'tab').map(row => row.id), ['terminal'])
  before.close()
  await guardClient(initial.guard.path).quit()
  assert.ok(await waitForEmpty(async () => !alive(initial.guard), 15_000))
  const parked = app.folder + '-parked'
  renameSync(app.folder, parked)
  const reopened = await app.open()
  assert.equal(reopened.state, 'started')
  const page = await app.signIn(reopened.address)
  const { backend, plugins } = page
  const check = async () => {
    const summary = await backend[methods.bootstrap]()
    assert.equal(summary.defaultDirectory, summary.workspace ? undefined : app.folder)
    return summary.workspace
  }
  assert.equal(await check(), null)
  assert.equal(existsSync(app.folder), false)
  assert.deepEqual(await snapshot(backend), saved)
  await setTabs(backend, 2, 'terminal', 'new')
  const changed = await snapshot(backend)
  assert.equal(changed.revision, 2)
  assert.deepEqual(changed.records.filter(row => row.type === 'tab').map(row => row.id), ['terminal', 'new'])
  const list = roster(page)
  await until(() => list.latest)
  const opened = await plugins.invoke('oa:terminal.create', terminal('terminal')) as unknown as TerminalInfo
  assert.equal(opened.cwd, app.home)
  const shell = await view(page, 'terminal')
  shell.type('print -r -- "started:$PWD"')
  await shell.see(/started:\S+\/home/)
  assert.equal(existsSync(app.folder), false)
  symlinkSync(parked, app.folder)
  assert.equal(await check(), null)
  rmSync(app.folder)
  renameSync(parked, app.folder)
  chmodSync(app.folder, 0o100)
  try { assert.equal(await check(), null) } finally { chmodSync(app.folder, 0o700) }
  assert.deepEqual(await check(), workspace)
  assert.equal(page.ended.aborted, false)
  await shell.close()
  page.close()
})

test('从已关闭卡片单独取回终端页签，两端看到同一编号，原 shell 继续运行', async t => {
  const app = await application(t)
  const a = await app.signIn((await app.open()).address)
  const b = await app.signIn((await app.open()).address)
  const left = roster(a)
  const right = roster(b)
  await until(() => left.latest && right.latest)
  await setTabs(a.backend, 1, 'one', 'two')
  const created = await a.plugins.invoke('oa:terminal.create', terminal('one')) as unknown as TerminalInfo
  const first = await view(a, 'one')
  first.type('export OA_RECOVERY=alive; print -r -- "before:$$"')
  const [, pid] = await first.see(/before:(\d+)/)
  await first.close()
  const feed = b.backend[methods.readLayout]()
  const reader = feed[Symbol.asyncIterator]()
  const initial = await reader.next()
  assert.equal(initial.done, false)
  const { records, hostId } = initial.value
  const canvasId = records.find(row => row.type === 'canvas')!.id
  const write = (sequence: number, edits: Edit[]) => a.backend[methods.editLayout]({ pageId: 'page', sequence, baseRevision: 0, edits })
  await write(2, [{ id: 'card', set: { closedAt: Date.now() } }])
  await until(() => !left.find('one') && !right.find('one'))
  await write(3, [
    { id: 'next', add: { type: 'card', canvasId, rect: { x: 0, y: 0, w: 800, h: 600 } } },
    { id: 'one', drop: true },
    { id: 'one', add: { type: 'tab', cardId: 'next', order: 0, hostId, kind: 'oa:terminal', state: { cwd: '/' } } },
  ])
  await until(() => left.find('one') && right.find('one'))
  for (const list of [left, right]) assert.equal(list.find('one')!.startedAt, created.startedAt)
  const second = await view(b, 'one')
  second.type('print -r -- "after:$$:$OA_RECOVERY"')
  assert.equal((await second.see(/after:(\d+):alive/))[1], pid)
  await feed.release()
})

test('后台重启缺档超过八秒仍保留两个终端，原文件恢复后接回原进程', { timeout: 60_000 }, async t => {
  const app = await application(t)
  const first = await app.open()
  const old = await app.signIn(first.address)
  const ids = ['one', 'two']
  await setTabs(old.backend, 1, ...ids)
  const shells: Identity[] = []
  for (const id of ids) {
    await old.plugins.invoke('oa:terminal.create', terminal(id))
    const port = await view(old, id)
    port.type('print -r -- "before:$$"')
    shells.push(identity(Number((await port.see(/before:(\d+)/))[1])))
  }

  const controller = guardClient(first.guard.path)
  const backend = await controller.get('backend')
  assert.ok(backend)
  const file = join(app.dataRoot, 'layout', 'canvas.json')
  const backup = join(app.dataRoot, 'backup')
  renameSync(file, backup)
  assert.ok(signal(backend, 'SIGKILL'))
  await until(async () => {
    const next = await controller.get('backend')
    return next && next.pid !== backend.pid
  }, 15_000)
  const reopened = await app.open()
  assert.equal(reopened.guard.pid, first.guard.pid)
  const page = await app.signIn(reopened.address)
  const list = roster(page)
  try {
    const missing = page.backend[methods.readLayout]()
    const failure = { code: 'oa:error.invalid', message: /layout\/canvas\.json/ }
    await assert.rejects(missing[Symbol.asyncIterator]().next(), failure)
    await assert.rejects(page.backend[methods.editLayout]({
      pageId: 'late', sequence: 1, baseRevision: 0, edits: [{ id: 'one', drop: true }],
    }), { ...failure, code: 'oa:error.unavailable' })
    await delay(10_500)
    assert.equal(existsSync(file), false)
    assert.deepEqual(shells.map(shell => alive(shell)), [true, true])
    renameSync(backup, file)
    const feed = page.backend[methods.readLayout]()
    const snapshot = await feed[Symbol.asyncIterator]().next()
    assert.equal(snapshot.done, false)
    assert.equal(snapshot.value.revision, 1)
    assert.deepEqual(snapshot.value.records.filter(row => row.type === 'tab').map(row => row.id), ids)
    await feed.release()
    await until(() => ids.every(id => list.find(id)))
    for (const [i, id] of ids.entries()) {
      const port = await view(page, id)
      port.type('print -r -- "after:$$"')
      assert.equal(Number((await port.see(/after:(\d+)/))[1]), shells[i]!.pid)
      assert.ok(alive(shells[i]!))
      await port.close()
    }
  } finally {
    await list.stop()
    page.close()
    old.close()
  }
})

test('启动文件延迟失败不占用最近目录，另一窗口同时成功仍按顺序入档', { timeout: 30_000 }, async t => {
  const app = await application(t, 'if [[ -f .fail ]]; then sleep 0.35; exit 1; fi\n')
  const left = await app.signIn((await app.open()).address)
  const right = await app.signIn((await app.open()).address)
  const list = roster(left)
  await until(() => list.latest)
  const paths = Array.from({ length: 12 }, (_, index) => join(app.home, 'folder-' + index))
  for (const path of paths) mkdirSync(path)
  const ids = paths.map((_, i) => 'term-' + i)
  await setTabs(left.backend, 1, ...ids, 'repeat')
  const file = join(app.dataRoot, 'preferences.json')
  const saved = () => JSON.parse(readFileSync(file, 'utf8')).data
  const streams = [left, right].map(page => page.plugins.subscribe('oa:terminal.directories'))
  const seen = streams.map(() => [] as string[][])
  const following = streams.map(async (stream, index) => {
    for await (const value of stream) seen[index]!.push((value as { paths: string[] }).paths)
  })
  async function create(page: Connection, i: number, id = ids[i]!) {
    const result = await page.plugins.invoke('oa:terminal.create', {
      ...terminal(id), cwd: paths[i]!, shell: '/bin/zsh',
    }) as unknown as TerminalInfo
    assert.equal(result.state, 'running')
  }
  try {
    await until(() => seen.every(log => log.length > 0))
    for (let i = 0; i < 10; i++) await create(left, i)
    const expected = paths.slice(0, 10).reverse()
    await until(() => seen.every(log => log.at(-1)?.length === 10))
    for (const log of seen) assert.deepEqual(log.at(-1), expected)
    const prior = readFileSync(file)
    const lengths = seen.map(log => log.length)
    writeFileSync(join(paths[10]!, '.fail'), '')
    writeFileSync(join(paths[4]!, '.fail'), '')
    await create(left, 10)
    await until(() => list.find(ids[10]!)?.state === 'failed')
    assert.deepEqual(readFileSync(file), prior)
    await Promise.all([create(left, 4, 'repeat'), create(right, 11)])
    const live = await view(right, ids[11]!)
    live.type('echo accepts-input-$$')
    await live.see(/accepts-input-\d+/)
    await until(() => list.find('repeat')?.state === 'failed')
    const final = [paths[11]!, ...expected.slice(0, 9)]
    await until(() => seen.every(log => log.at(-1)?.[0] === paths[11]))
    assert.equal(saved().revision, 11)
    assert.deepEqual(saved().records.terminalDirectories, final)
    seen.forEach((log, i) => assert.deepEqual(log.slice(lengths[i]), [final]))
    await live.close()
  } finally {
    await Promise.all(streams.map(stream => stream.release()))
    await Promise.all(following)
    await list.stop()
  }
})
