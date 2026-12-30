import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

const browser = browserPages()

test('两窗共用已选模型，翻看菜单和移动高亮只留在当前窗口', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-choices-'))
  const first = await browser()
  const second = await browser()
  let app: Awaited<ReturnType<typeof startWeb>> | undefined
  t.after(async () => {
    try {
      await Promise.all([first.page.close(), second.page.close()])
      await app?.close()
    } finally {
      discard(root)
    }
  })
  const { file, settings, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const source = JSON.parse(readFileSync(settings.providerSource, 'utf8'))
  source.agents.providers[settings.providers[0]!.id].models.push({ id: 'second-model', label: '第二个模型' })
  writeFileSync(settings.providerSource, JSON.stringify(source))
  app = await startWeb(file)
  const a = first.page
  const b = second.page
  a.setDefaultTimeout(12000)
  b.setDefaultTimeout(12000)
  const launch = new URL(app.issueLaunchUrl())
  launch.search = '?oa:chat'
  await a.goto(launch.href)
  await a.locator('textarea.input').fill('共享草稿')
  await b.goto(app.issueLaunchUrl())
  await t.waitFor(async () => assert.equal(await b.locator('textarea.input').inputValue(), '共享草稿'), { timeout: 15000 })
  await a.locator('.segment').click()
  await a.getByRole('button', { name: '第二个模型', exact: true }).waitFor()
  await a.keyboard.press('ArrowDown')
  assert.ok(await b.locator('.models').isHidden())
  assert.equal(await b.locator('.segment b').innerText(), 'Test')
  await a.getByRole('button', { name: '第二个模型', exact: true }).click()
  await t.waitFor(async () => assert.equal(await b.locator('.segment b').innerText(), '第二个模型'))
  assert.ok(await a.locator('.models').isVisible())
  assert.ok(await b.locator('.models').isHidden())
  assert.equal(await b.locator('textarea.input').inputValue(), '共享草稿')
  assert.deepEqual([...first.errors, ...second.errors], [])
})
