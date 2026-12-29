import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { openShell } from '../src/host/shell.ts'
import { capture, options, setup } from './helpers.ts'
import { closeTogether } from './closing.ts'

test('并行关闭八个终端不影响旁边的终端', () => closeTogether(1))

test('目录、环境、登录及交互设置，启动文件不重读', async (t) => {
  const app = await setup()
  t.after(app.dispose)
  const settings = options(app.root, 'login')
  const token = crypto.randomUUID()
  writeFileSync(join(app.home, '.zprofile'), 'typeset -gi profile; (( ++profile ))\n')
  writeFileSync(join(app.home, '.zshrc'), 'typeset -gi rc; (( ++rc )); unset HISTFILE\n')
  const shell = openShell(app.records, {
    ...settings, env: { ...settings.env, MONKEY: token, TEST_TOKEN: token, TERM: 'x', COLORTERM: 'x', TERM_PROGRAM: 'x' },
  })
  const output = capture(shell)
  shell.terminal.write('[[ -o interactive && -o login && $PWD -ef $HOME && $MONKEY == $TEST_TOKEN && -n $MONKEY && $TERM == xterm-256color && $COLORTERM == truecolor && $TERM_PROGRAM == iTerm.app && -z ${ZDOTDIR+x} ]] && print "SUCCESS=$profile,$rc;"\r')
  try {
    await output(/SUCCESS=1,1;/)
  } finally {
    await shell.close()
  }
  assert.equal(existsSync(app.records.directory('login')), false)
})

test('路径、目录和启动文件三种错误有原因，不换 shell 或目录', async (t) => {
  const app = await setup()
  t.after(app.dispose)
  const settings = options(app.root, 'failed')
  const missing = join(app.home, 'absent')
  assert.throws(() => openShell(app.records, { ...settings, shell: missing }), /absent.*设置 → 终端/)
  assert.throws(() => openShell(app.records, { ...settings, cwd: missing }), /absent 不在了/)
  writeFileSync(join(app.home, '.zshrc'), 'exit 1\n')
  const { code, reason } = await app.open('exit').done
  assert.equal(code, 1)
  assert.match(reason!, /zsh.*退出码 1/)
  assert.equal(existsSync(app.records.directory('exit')), false)
})

test('独立项目目录与带空格的 ZDOTDIR，各启动文件依次只执行一次', async (t) => {
  const app = await setup()
  t.after(app.dispose)
  const project = join(app.root, 'project')
  const dots = join(app.root, 'custom dots')
  mkdirSync(project)
  mkdirSync(dots)
  for (const name of ['zshenv', 'zprofile', 'zshrc']) writeFileSync(join(dots, '.' + name), `order+=${name}\n`)
  const spec = options(app.root, 'custom')
  const shell = openShell(app.records, { ...spec, cwd: project, env: { ...spec.env, ZDOTDIR: dots } })
  try {
    const output = capture(shell)
    shell.terminal.write('[[ $PWD -ef $HOME/../project && $ZDOTDIR -ef $HOME/../custom\\ dots ]] && print TEST=$order; exit\r')
    await output(/TEST=zshenvzprofilezshrc/)
  } finally { await shell.close() }
})
