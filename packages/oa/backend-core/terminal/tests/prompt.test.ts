import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Prompt } from '../src/host/prompt.ts'
import { Shadow } from '../src/host/screen.ts'
import { openShell } from '../src/host/shell.ts'
import { capture, options, setup, until } from './helpers.ts'
import { palette, watch } from './screen-helpers.ts'

const modernBash = '/opt/homebrew/bin/bash'

async function session(t: TestContext, command = '/bin/zsh', files: Record<string, string> = {}) {
  const app = await setup()
  for (const [name, content] of Object.entries(files)) writeFileSync(join(app.home, name), content)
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
  return { ...app, prompt, view, attach, send, state, shadow, shell }
}

// The command is reported before its process exists. Ctrl+C sent in between reaches the shell and is lost.
async function interruptSleep({ shell, send }: { shell: ReturnType<typeof openShell>; send(text: string): void }) {
  await until(() => shell.terminal.process === 'sleep')
  send('\x03')
}

async function atHome(app: { state(): { title: string } }) {
  await until(() => app.state().title === '~')
}

test('命令带参数，运行时用作标题，回到提示符后清空', async (t) => {
  const app = await session(t)
  await atHome(app)
  const updates: string[] = []
  const unsubscribe = app.prompt.subscribe(() => updates.push(app.state().title))
  app.send('sleep 30\r')
  await until(() => app.state().program === 'sleep 30')
  assert.equal(app.state().title, 'sleep 30')
  await interruptSleep(app)
  await until(() => app.state().program === null)
  assert.deepEqual(updates, ['sleep 30', '~'])
  unsubscribe()
})

test('目录和程序标题、手动标题按优先级更新', async (t) => {
  const app = await session(t)
  await atHome(app)
  mkdirSync(join(app.home, '项目 1'))
  app.send("cd '项目 1'\r")
  await until(() => app.state().title === '项目 1')
  assert.equal(app.state().cwd, join(app.home, '项目 1'))
  app.send("printf '\\033]2;program title\\007'; sleep 30\r")
  await until(() => app.state().title === 'program title')
  app.prompt.rename('自定')
  assert.equal(app.state().title, '自定')
  app.prompt.rename('')
  assert.equal(app.state().title, 'program title')
  await interruptSleep(app)
  await until(() => app.state().title === '项目 1')
})

test('一条命令有好几行，标题只取第一行，命令完整保留', async (t) => {
  const app = await session(t)
  await atHome(app)
  app.send('\x1b[200~sleep 30 &&\ntrue\x1b[201~\r')
  await until(() => app.state().program === 'sleep 30 &&\ntrue')
  assert.equal(app.state().title, 'sleep 30 &&')
})

const showTitle = 'show() { print -n "\\e]2;mine:$PWD\\a" }\n'
for (const [name, config] of [
  ['追加的钩子', showTitle + 'add-zsh-hook precmd show\n'],
  ['排在最前面的钩子', showTitle + 'precmd_functions=(show $precmd_functions)\n'],
  ['改过数组下标的选项', showTitle + 'setopt ksh_arrays\nprecmd_functions=(show ${precmd_functions[@]})\n'],
  ['名叫 precmd 的函数', 'precmd() { print -n "\\e]2;mine:$PWD\\a" }\n'],
] as const) {
  test(`主人自己在提示符上设的标题照样算数：${name}`, async (t) => {
    const app = await session(t, '/bin/zsh', { '.zshrc': 'PROMPT="READY> "\nunset HISTFILE\n' + config })
    await until(() => app.state().title === 'mine:' + app.home)
    app.send("printf '\\033]2;program\\007'; sleep 30\r")
    await until(() => app.state().title === 'program')
    await interruptSleep(app)
    await until(() => app.state().program === null && app.state().title === 'mine:' + app.home)
    await app.shadow.drain()
    assert.equal(app.state().title, 'mine:' + app.home)
  })
}

test('主人的 precmd 函数不设标题时照样清掉，每次提示符只跑一次，中途换了也认', async (t) => {
  const app = await session(t, '/bin/zsh', { '.zshrc': 'PROMPT="READY> "\nunset HISTFILE\nprecmd() { (( ++prompts )) }\n' })
  await atHome(app)
  async function program() {
    app.send("printf '\\033]2;program\\007'; sleep 30\r")
    await until(() => app.state().title === 'program')
    await interruptSleep(app)
    await until(() => app.state().program === null)
    await atHome(app)
  }
  await program()
  const output = capture(app.shell)
  app.send('print PROMPTS=$prompts.; precmd() { replaced=yes }\r')
  await output(/PROMPTS=2\./)
  await until(() => app.state().program === null)
  await program()
  const replaced = capture(app.shell)
  app.send('print REPLACED=$replaced.$prompts.\r')
  await replaced(/REPLACED=yes\.2\./)
})

test('新版 bash 读登录配置，报目录和命令，退出的程序不留标题', { skip: !existsSync(modernBash) }, async (t) => {
  const app = await session(t, modernBash, {
    '.bash_profile': 'export FROM_PROFILE=yes\n[[ $PROFILE_SEEN ]] && FROM_PROFILE=twice\nPROFILE_SEEN=1\nunset HISTFILE\nHISTTIMEFORMAT="%F %T "\n',
    '.profile': 'export FROM_PROFILE=wrong\n',
  })
  await atHome(app)
  const output = capture(app.shell)
  app.send('echo LOGIN=$FROM_PROFILE.\r')
  await output(/LOGIN=yes\./)
  mkdirSync(join(app.home, 'work'))
  app.send('cd work\r')
  await until(() => app.state().title === 'work' && app.state().cwd === join(app.home, 'work'))
  app.send("printf '\\033]2;program\\007'; sleep 30\r")
  await until(() => app.state().title === 'program')
  assert.equal(app.state().program, "printf '\\033]2;program\\007'; sleep 30")
  await interruptSleep(app)
  await until(() => app.state().program === null && app.state().title === 'work')
  app.send('(exit 7)\r')
  const status = capture(app.shell)
  app.send('echo STATUS=$?.\r')
  await status(/STATUS=7\./)
})

test('bash 自己的 PROMPT_COMMAND 设的标题照样算数', { skip: !existsSync(modernBash) }, async (t) => {
  const app = await session(t, modernBash, {
    '.bash_profile': 'unset HISTFILE\nPROMPT_COMMAND=\'printf "\\e]2;mine:%s\\a" "$PWD"\'\n',
  })
  await until(() => app.state().title === 'mine:' + app.home)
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
  await atHome(app)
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
    if (frame.type === 'output' && frame.text.includes('DONE-0')) throw new Error('detached')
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
  let shell!: ReturnType<typeof openShell>
  class ObservedPrompt extends Prompt {
    constructor(...args: ConstructorParameters<typeof Prompt>) {
      super(...args)
      shell = args[0]
    }
  }
  const registry = new Registry({ Prompt: ObservedPrompt, env }, app.records, () => {})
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
  await interruptSleep({ shell, send: text => view.input({ type: 'text', text }) })
  await until(() => info.program === null)
  registry.get('live').rename('')
  view.input({ type: 'text', text: "cd ..; printf '\\a'\r" })
  await until(() => info.attention && info.cwd === app.root)
  view.input({ type: 'enter' })
  assert.equal(info.attention, false)
  view.close()
})
