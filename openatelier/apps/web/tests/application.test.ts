import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, identity, processes, signal, waitForEmpty, type Identity } from '@openatelier/backend-core-guard'
import { methods, type TerminalDown, type TerminalInfo, type TerminalUp } from '@openatelier/contracts-backend'
import { openApplication } from '../src/application.ts'
import { browser } from './browser.ts'
import { deployment } from './deployment.ts'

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
  const { dataRoot, file } = deployment(root, 'claude')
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
    rmSync(root, { recursive: true, force: true })
  })
  const connect = browser(t)
  async function signIn(address: string) {
    const page = await connect(address)
    await until(async () => (await page.backend[methods.bootstrap]()).status === 'oa:ready')
    return page
  }
  return { home, dataRoot, file, open, addresses, signIn }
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
      port.send({ type: 'processed', sequence: frame.sequence })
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
const layoutOf = (...ids: string[]) => JSON.stringify({
  version: 1, primary: 'a', selected: 'a', muted: false, deleted: [],
  boards: [{ hidden: false, canvas: {
    id: 'a', name: 'a', color: 'purple', mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, closed: [],
    cards: [{ id: 'card', x: 0, y: 0, w: 800, h: 600, z: 1, selected: ids[0], tabs: ids.map(id => ({ id, kind: 'oa:terminal', state: { cwd: '/' } })) }],
  } }],
})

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
  await page.backend[methods.saveLayout]({ revision: 0, layout: layoutOf('one', 'two') })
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
  const { shells } = await plugins.invoke('oa:terminal.shells', {}) as { shells: string[] }
  assert.ok(shells.includes('/bin/zsh'))
  assert.equal((await plugins.invoke('oa:terminal.fonts', {}) as string[])[0], 'Monaco')

  one.type('nohup sleep 100 & sleep 200')
  await until(() => list.find('one')?.program === 'nohup sleep 100 & sleep 200')
  const interrupted = await plugins.invoke('oa:app.interrupted', {}) as unknown as { terminals: TerminalInfo[] }
  assert.deepEqual(interrupted.terminals.map(item => item.id), ['one', 'two'])

  const everyone = family(first.guard)
  assert.ok(everyone.some(member => member.pid === Number(pid)) && everyone.length >= 8)
  const secrets = app.addresses.map(address => new URL(address).hash.split('=')[1]!)
  const saved = readFileSync(join(app.dataRoot, 'layout', 'layout.json'), 'utf8')
  const beforeQuit = list.received.length
  await plugins.invoke('oa:app.quit', {})
  assert.equal(await one.ended, 'oa:error.unavailable')
  assert.ok(await waitForEmpty(async () => {
    const table = processes()
    return !everyone.some(member => alive(member, table))
  }, 12_000))
  assert.equal(readFileSync(join(app.dataRoot, 'layout', 'layout.json'), 'utf8'), saved)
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
  const page = await app.signIn(address)
  const list = roster(page)
  await until(() => list.latest)
  assert.ok(!existsSync(loggedIn))
  const { backend, plugins } = page
  await backend[methods.saveLayout]({ revision: 0, layout: layoutOf('one') })
  await plugins.invoke('oa:terminal.create', terminal('one'))
  assert.ok(existsSync(loggedIn))
  const one = await view(page, 'one')
  one.type('print -r -- "pid:$$:$LOGIN_DONE"')
  const shell = identity(Number((await one.see(/pid:(\d+):yes/))[1]))
  await backend[methods.saveLayout]({ revision: 1, layout: layoutOf('other') })
  await until(() => list.latest?.length === 0)
  await delay(1000)
  await backend[methods.saveLayout]({ revision: 2, layout: layoutOf('one') })
  await until(() => list.find('one'))
  assert.ok(alive(shell))
  await backend[methods.saveLayout]({ revision: 3, layout: layoutOf('other') })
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
  await backend[methods.saveLayout]({ revision: 0, layout: layoutOf('one') })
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
  await backend[methods.saveLayout]({ revision: 1, layout: layoutOf('other') })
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

test('起不来时说出原因，不留看守', async (t) => {
  const app = await application(t)
  writeFileSync(app.file, '{')
  await assert.rejects(app.open(), /oa:error\.invalid/)
  assert.deepEqual(app.addresses, [])
  const guards = join(app.dataRoot, 'run', 'guard')
  await until(() => readdirSync(guards).every(name => name === 'current') && readdirSync(join(guards, 'current')).length === 0)
})
