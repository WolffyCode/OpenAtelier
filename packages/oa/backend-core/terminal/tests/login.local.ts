import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { getLoginEnvironment } from '@openatelier/backend-core-configuration'
import { Records } from '../src/host/records.ts'
import { Shadow } from '../src/host/screen.ts'
import { openShell } from '../src/host/shell.ts'
import { Prompt } from '../src/host/prompt.ts'
import { until } from './helpers.ts'
import { palette, watch } from './screen-helpers.ts'

test('隔离主目录中的本机 zsh 配置能进入提示符、执行并再次回到提示符', async () => {
  const root = realpathSync(process.env.OA_DATA_ROOT!)
  const home = realpathSync(process.env.HOME!)
  assert.ok(home !== realpathSync(userInfo().homedir) && home === join(root, 'home'))
  assert.ok(existsSync(join(home, '.zshrc')))
  const env = await getLoginEnvironment()
  assert.ok(env === await getLoginEnvironment())
  const records = await Records.open(root)
  const shell = openShell(records, { env, cwd: home, shell: '/bin/zsh', cols: 120, rows: 36, id: 'local' })
  const shadow = new Shadow(shell.terminal, palette, 10_000, null)
  const prompt = new Prompt(shell, shadow, '')
  try {
    const view = await watch(shadow, 0, () => {})
    await until(() => prompt.getSnapshot().program === null && shadow.emulator.modes.bracketedPasteMode)
    assert.ok(prompt.getSnapshot().cwd === home)
    let reported = false
    prompt.subscribe(() => {
      if (prompt.getSnapshot().program === 'print -r -- ok > returned') reported = true
    })
    const marker = join(home, 'returned')
    view.input({ type: 'text', text: 'print -r -- ok > returned\r' })
    await until(() => reported && existsSync(marker) && prompt.getSnapshot().program === null)
  } finally {
    prompt.dispose()
    await shadow.dispose()
    await shell.close()
    records.dispose()
  }
})
