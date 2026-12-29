import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Prompt } from '../src/host/prompt.ts'
import { Shadow } from '../src/host/screen.ts'
import { openShell } from '../src/host/shell.ts'
import { capture, options, setup, until } from './helpers.ts'
import { palette, watch } from './screen-helpers.ts'

async function session(t: TestContext, command = '/bin/zsh') {
  const app = await setup()
  const shell = openShell(app.records, { ...options(app.root, 'prompt'), shell: command })
  const shadow = new Shadow(shell.terminal, palette, 10_000, null)
  const prompt = new Prompt(shell, shadow, '')
  t.after(async () => {
    prompt.dispose()
    await shadow.dispose()
    await shell.close()
    await app.dispose()
  })
  const attach = () => watch(shadow, 0, () => {})
  const view = await attach()
  const send = (text: string) => view.input({ type: 'text', text })
  const state = () => prompt.getSnapshot()
  if (command === '/bin/zsh') await until(() => state().title === '~')
  return { ...app, prompt, view, attach, send, state, shadow, shell }
}

test('命令带参数，运行时用作标题，回到提示符后清空', async (t) => {
  const app = await session(t)
  const updates: string[] = []
  const unsubscribe = app.prompt.subscribe(() => updates.push(app.state().title))
  app.send('sleep 30\r')
  await until(() => app.state().program === 'sleep 30')
  assert.equal(app.state().title, 'sleep 30')
  app.send('\x03')
  await until(() => app.state().program === null)
  assert.deepEqual(updates, ['sleep 30', '~'])
  unsubscribe()
})

test('目录和程序标题、手动标题按优先级更新', async (t) => {
  const app = await session(t)
  assert.equal(app.state().title, '~')
  mkdirSync(join(app.home, '项目 1'))
  app.send("cd '项目 1'\r")
  await until(() => app.state().title === '项目 1')
  assert.equal(app.state().cwd, join(app.home, '项目 1'))
  app.send("printf '\\033]2;program title\\007'\r")
  await until(() => app.state().title === 'program title')
  app.prompt.rename('自定')
  assert.equal(app.state().title, '自定')
  app.prompt.rename('')
  assert.equal(app.state().title, 'program title')
})

test('两个观看者独立进入、离开、断开；响铃与 OSC 9、777 亮点，9;4 不亮', async (t) => {
  const app = await session(t)
  const a = app.view
  const b = await app.attach()
  async function emit(sequence: string, attention: boolean) {
    const output = capture(app.shell)
    app.shell.terminal.write(`printf '${sequence}'; print SENT-$?\r`)
    await output(/SENT-0/)
    await app.shadow.drain()
    assert.equal(app.state().attention, attention)
  }
  for (const value of ['\\a', '\\033]9;look\\a', '\\033]777;notify;hello;world\\a']) {
    await emit(value, true)
    a.input({ type: 'enter' })
    a.input({ type: 'enter' })
    assert.equal(app.state().attention, false)
    await emit(value, false)
    a.input({ type: 'leave' })
    a.input({ type: 'leave' })
  }
  await emit('\\033]9;4;1;50\\a', false)
  a.input({ type: 'size', cols: 125, rows: 35 })
  b.input({ type: 'size', cols: 111, rows: 30 })
  assert.equal(app.shell.terminal.cols, 125)
  a.input({ type: 'enter' })
  b.input({ type: 'enter' })
  a.input({ type: 'leave' })
  await emit('\\a', false)
  b.close()
  await emit('\\a', true)
  a.input({ type: 'enter' })
  assert.equal(app.state().attention, false)
})

test('系统 bash 3.2 不报命令、不随 cd 改目录，标题和响铃仍有效', async (t) => {
  const app = await session(t, '/bin/bash')
  const output = capture(app.shell)
  app.send('cd ..; echo BASH=$BASH_VERSION\r')
  await output(/BASH=3\.2\./)
  assert.equal(app.state().cwd, app.home)
  assert.equal(app.state().title, 'bash')
  assert.equal(app.state().program, null)
  app.send("printf '\\033]2;custom\\a\\a'\r")
  await until(() => app.state().attention)
  assert.equal(app.state().title, 'custom')
})

test('离开不让别的窗口接管尺寸，重连重新进入，发送失败等于离开', async (t) => {
  const app = await session(t)
  const a = app.view
  const b = await app.attach()
  a.input({ type: 'enter' })
  a.input({ type: 'size', cols: 101, rows: 30 })
  a.input({ type: 'leave' })
  b.input({ type: 'size', cols: 109, rows: 31 })
  assert.equal(app.shell.terminal.cols, 101)
  async function ring(expected: boolean) {
    const output = capture(app.shell)
    app.send("printf '\\a'; print DONE-$?\r")
    await output(/DONE-0/)
    await app.shadow.drain()
    assert.equal(app.state().attention, expected)
  }
  await ring(true)
  const failed = await watch(app.shadow, 0, (frame) => {
    if (frame.type === 'output') throw new Error('detached')
  })
  failed.input({ type: 'enter' })
  await ring(false)
  await ring(true)
  const next = await app.attach()
  next.input({ type: 'enter' })
  assert.equal(app.state().attention, false)
  await ring(false)
  next.input({ type: 'leave' })
  await ring(true)
})

test('名册直接使用实际 shell 的当前命令、标题、目录和橙点', async (t) => {
  const { Registry } = await import('../src/host/roster.ts')
  const app = await setup()
  const { env, ...create } = options(app.root, 'live')
  const registry = new Registry({ Prompt, env }, app.records, () => {})
  t.after(async () => { await registry.dispose(); await app.dispose() })
  registry.setPalette(palette)
  registry.setTabs(['live'])
  const info = await registry.create({ ...create, title: '', history: 100, notice: null }, false)
  const view = await registry.get('live').attach(() => {})
  assert.ok(view)
  await until(() => info.title === '~')
  view.input({ type: 'text', text: 'sleep 20\r' })
  await until(() => info.program === 'sleep 20')
  assert.equal(info.title, 'sleep 20')
  registry.get('live').rename('custom')
  assert.equal(info.title, 'custom')
  view.input({ type: 'text', text: '\x03' })
  await until(() => info.program === null)
  registry.get('live').rename('')
  view.input({ type: 'text', text: "cd ..; printf '\\a'\r" })
  await until(() => info.attention && info.cwd === app.root)
  view.input({ type: 'enter' })
  assert.equal(info.attention, false)
  view.close()
})
