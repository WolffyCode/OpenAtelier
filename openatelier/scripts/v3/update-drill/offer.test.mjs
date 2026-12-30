import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { verifyOffer } from './offer.mjs'

const load = createRequire(resolve('package.json'))
const workflow = readFileSync(new URL('../../../../.github/workflows/oa-v3-public-check.yml', import.meta.url), 'utf8')

test('the published upgrade check cannot write releases or access a signing environment', () => {
  const spec = load('yaml').parse(workflow)
  assert.deepEqual(spec.on, { push: { branches: ['oa-verify-beta-0.1.1'] } })
  assert.deepEqual(spec.permissions, { contents: 'read' })
  assert.deepEqual(Object.keys(spec.jobs), ['verify'])
  const job = spec.jobs.verify
  assert.deepEqual(job.permissions, { contents: 'read' })
  assert.equal(job.environment, undefined)
  assert.doesNotMatch(workflow, /secrets\.|GH_TOKEN|write:|release\.mjs|sign\.mjs|pack\.mjs/)
  assert.ok(job.steps.some(step => step.run?.endsWith('public.mjs --released')))
})

test('visible version, adjacent size, notes, state and download control must all match', async t => {
  const { chromium } = createRequire(resolve('frontend/browser-test/package.json'))('playwright-core')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(2000)
  const html = '<div data-oa-update="available"><li><p role="status">新版本 0.1.1<small>431 MB</small></p><ul><li>测试升级</li></ul><button>下载</button></li></div>'
  await page.setContent(html)
  const card = page.locator('[data-oa-update]')
  const check = () => verifyOffer(card, '0.1.1', 430861450, '- 测试升级')
  assert.equal(await card.getByText('新版本 0.1.1', { exact: true }).isVisible(), false)
  await check()
  for (const [source, replacement] of [['0.1.1', '0.1.10'], ['431 MB', '43 MB'], ['测试升级', '其他更新'],
    ['available', 'downloading'], ['下载', '取消'], ['<button>', '<button disabled>']]) {
    await page.setContent(html.replace(source, replacement))
    await assert.rejects(check())
  }
})
