/** The desktop starts with just a workspace. Use the real service with only private CLI fixtures on PATH. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { browserPages } from '@openatelier/frontend-browser-test'
import { alive, guardClient, waitForEmpty } from '@openatelier/backend-core-guard'
import { openApplication } from '../src/application.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

const browser = browserPages()
const fixture = new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url)

for (const installed of ['claude', 'codex', null]) {
  test('没有 Paseo 配置，' + (installed ? '只装 ' + installed : '两家都没装'), { timeout: 45000 }, async t => {
    const root = realpathSync(mkdtempSync('/tmp/oa-builtins-'))
    const { page, errors } = await browser()
    let guard: Awaited<ReturnType<typeof openApplication>>['guard'] | undefined
    t.after(async () => {
      try {
        await page.close()
        if (guard && alive(guard)) await guardClient(guard.path).quit()
        if (guard) assert.ok(await waitForEmpty(async () => !alive(guard!), 15000))
      } finally {
        discard(root)
      }
    })
    const { file, bin, settings, executablePath } = deployment(root)
    const home = isolatedLogin(root, executablePath)
    writeFileSync(file, JSON.stringify({ workspacePath: settings.workspacePath }))
    writeFileSync(join(home, 'fixture'), 'test')
    for (const id of ['claude', 'codex']) {
      const command = join(bin, id)
      if (id === installed) writeFileSync(command, '#!' + process.execPath + '\n' + readFileSync(fixture, 'utf8'))
      else rmSync(command)
    }
    writeFileSync(join(home, '.zshrc'), 'if [[ -t 0 ]]; then print ready > "$HOME/terminal-ready"; fi\n')
    let address = ''
    const opened = await openApplication(file, url => { address = url })
    guard = opened.guard
    const url = new URL(address)
    url.search = '?oa:chat'
    page.setDefaultTimeout(15000)
    await page.goto(url.href)
    const input = page.locator('textarea.input')
    await input.waitFor()
    const send = page.getByRole('button', { name: '发送', exact: true })
    await page.locator('.segment').click()
    const cli = page.locator('.model-columns .choice-column').first()
    await cli.getByRole('button', { name: 'Claude', exact: true }).waitFor()
    await cli.getByRole('button', { name: 'Codex', exact: true }).waitFor()
    for (const name of ['Claude', 'Codex']) {
      if (name.toLowerCase() === installed) continue
      await cli.getByRole('button', { name, exact: true }).click()
      const reason = page.locator('.models small.choice-reason')
      await t.waitFor(async () => {
        const text = (await reason.allTextContents()).join('')
        assert.ok(text && !text.includes('加载中'))
      }, { timeout: 15000 })
      t.diagnostic(name + ' 缺失时：' + (await page.locator('.models').innerText()).slice(0, 320))
    }
    if (installed) {
      const name = installed === 'codex' ? 'Codex' : 'Claude'
      await cli.locator('button:not(.unavailable)').filter({ hasText: name }).waitFor()
    }
    await page.keyboard.press('Escape')
    await input.fill('第一句')
    if (installed) {
      await send.click()
      await page.getByText('fixture answer', { exact: true }).waitFor()
    } else {
      assert.ok(await send.isDisabled())
      await page.keyboard.press('Meta+Shift+KeyD')
      await page.locator('.gridTile').filter({ hasText: '终端' }).click()
      await page.locator('.xterm-screen').waitFor()
      await t.waitFor(() => assert.ok(existsSync(join(home, 'terminal-ready'))), { timeout: 10000 })
      await page.locator('.xterm-screen').click()
      await page.keyboard.type('printf verified > "$HOME/terminal-result"')
      await page.keyboard.press('Enter')
      await t.waitFor(() => assert.equal(readFileSync(join(home, 'terminal-result'), 'utf8'), 'verified'), { timeout: 10000 })
    }
    assert.equal(existsSync(join(home, '.paseo')), false)
    assert.deepEqual(errors, [])
  })
}
