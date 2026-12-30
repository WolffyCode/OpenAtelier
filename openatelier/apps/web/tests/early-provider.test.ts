/** Local commands and the real discovery deadline. No account or remote model. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { configureProvider, discard } from './deployment.ts'

const open = browserPages()

for (const scenario of ['只有 Codex', 'Claude 超时', '先点已就绪的 Codex']) {
  test('清单回来前输入第一句 · ' + scenario, async (t) => {
    const root = realpathSync(mkdtempSync('/tmp/oa-early-'))
    const { page, errors } = await open()
    const { file, dataRoot, config, home } = configureProvider(root)
    let app: Awaited<ReturnType<typeof startWeb>> | undefined
    t.after(async () => {
      try {
        await page.close()
        await app?.close()
      } finally { discard(root) }
    })
    const manual = scenario === '先点已就绪的 Codex'
    const claude = join(root, 'bin/claude')
    const hold = join(home, 'hold-initialize')
    writeFileSync(hold, 'wait')
    writeFileSync(join(home, 'fixture'), 'test')
    writeFileSync(file, JSON.stringify({ workspacePath: config.workspacePath,
      providers: [{ id: 'claude', family: 'claude' }, { id: 'codex', family: 'codex' }] }))
    if (scenario === '只有 Codex') rmSync(claude)
    else {
      // Shorten only the test daemon's existing deadline. The first executable never answers its version probe.
      process.env.PASEO_PROVIDER_REFRESH_TIMEOUT_MS = manual ? '30000' : '4000'
      writeFileSync(claude, '#!' + process.execPath + '\nsetTimeout(() => process.exit(1), 35000)\n')
    }
    const states = new Map<string, string>()
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.includes('provider')) return
      JSON.parse(payload, (_key, value) => {
        if (value?.provider && value?.status) states.set(value.provider, value.status)
        return value
      })
    }))
    const draft = () => {
      const { data } = JSON.parse(readFileSync(join(dataRoot, 'layout/canvas.json'), 'utf8'))
      return data.records.find((row: { kind?: string }) => row.kind === 'oa:chat')?.state
    }
    app = await startWeb(file)
    const url = new URL(app.issueLaunchUrl())
    url.search = '?oa:chat'
    page.setDefaultTimeout(15000)
    await page.goto(url.href)
    const input = page.locator('textarea.input')
    await input.fill('第一句')
    const send = page.getByRole('button', { name: '发送', exact: true })
    const trigger = page.locator('.segment')
    await t.waitFor(() => assert.ok(existsSync(join(home, 'starting'))), { timeout: 15000 })
    await t.waitFor(() => assert.equal(draft()?.source?.path, config.workspacePath), { timeout: 10000 })
    assert.equal(draft().input.text, '第一句')
    assert.equal(draft().provider, undefined)
    assert.equal(await trigger.locator('b').innerText(), '正在检测')
    assert.equal(await trigger.getAttribute('aria-label'), '提供方与模型 正在检测')
    assert.ok(await send.isDisabled())
    rmSync(hold)
    await t.waitFor(() => assert.equal(states.get('codex'), 'ready'), { timeout: 15000 })
    if (manual) {
      assert.equal(states.get('claude'), 'loading')
      assert.equal(await trigger.locator('b').innerText(), '正在检测')
      await trigger.click()
      await page.locator('.choice-column').first().getByRole('button', { name: 'Codex', exact: true }).click()
      await page.keyboard.press('Escape')
      assert.equal(states.get('claude'), 'loading')
      assert.ok(await send.isEnabled())
    }
    await t.waitFor(() => assert.equal(draft()?.provider, 'codex'), { timeout: 15000 })
    assert.equal(states.get('claude'), manual ? 'loading' : scenario === '只有 Codex' ? 'unavailable' : 'error')
    await send.click()
    await page.getByText('fixture answer', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  })
}
