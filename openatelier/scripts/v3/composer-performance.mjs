/** Run after building on an exclusive lane. Pass the path of a new JSON report; --smoke checks the rig only. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { loadavg } from 'node:os'
import { test } from 'node:test'
import { browserPages } from '../../../packages/oa/frontend/browser-test/lib/index.js'
import { discard } from '../../apps/web/tests/deployment.ts'
import { install, observe } from './chat/observe.mjs'
import { stage } from './chat/pair.mjs'
import { overhead, report, summarize, visible } from './chat/timing.mjs'

const smoke = process.argv.includes('--smoke')
const count = smoke ? 3 : 100
const warmup = smoke ? 1 : 5
const open = browserPages()
const methods = ['oa:chat.send', 'oa:chat.cancel']

test('输入到气泡、发送和停止的三层增量', { timeout: 240000 }, async t => {
  assert.equal(process.env.PASEO_HOME, undefined)
  const { page, errors } = await open({ viewport: { width: 1440, height: 940 } })
  const root = realpathSync(mkdtempSync('/tmp/oa-composer-timing-'))
  let app
  t.after(async () => {
    await page.close()
    await app?.close()
    discard(root)
  })
  install()
  const side = stage(root, 'codex', { turns: [{ prompt: '准备', steps: [{ type: 'text', text: '就绪' }] }],
    fallback: { steps: [{ type: 'hold' }] } })
  side.activate()
  const { startWeb } = await import('../../apps/web/src/server.ts')
  app = await startWeb(side.file)
  const read = await observe(page, methods)
  const url = new URL(app.issueLaunchUrl())
  url.search = '?oa:chat'
  page.setDefaultTimeout(10000)
  await page.goto(url.href)
  const input = page.locator('textarea.input')
  const send = page.getByRole('button', { name: '发送', exact: true })
  const stop = page.getByRole('button', { name: '停止', exact: true })
  await input.fill('准备')
  await send.click()
  await page.getByText('就绪', { exact: true }).waitFor()
  const load = []
  const evidence = []
  const times = []
  for (let i = 0; i < warmup + count; i++) {
    const text = '本轮核对 ' + String(i).padStart(3, '0')
    await send.waitFor()
    await input.fill(text)
    const ms = await visible(page, { selector: '.bubble', text, key: 'Enter',
      onFrame: frame => { if (i >= warmup) evidence.push(frame) } }, () => input.press('Enter'))
    await stop.click()
    await send.waitFor()
    if (i >= warmup) {
      times.push(ms)
      load.push(loadavg()[0])
    }
  }
  const rows = await read()
  assert.equal(rows.length, 2 * (warmup + count))
  assert.ok(rows.every(row => row.events[0].kind === 'result'))
  assert.deepEqual(errors, [])
  const samples = methods.map(method => overhead(rows, method).slice(warmup))
  if (smoke) return
  const results = { bubble: summarize(times), send: summarize(samples[0]), stop: summarize(samples[1]), evidence, load }
  report(process.argv[2], { warmup, chrome: page.context().browser().version(), viewport: page.viewportSize() }, results)
  assert.ok(results.bubble.p95 <= 50)
  assert.ok(results.send.p95 <= 20)
  assert.ok(results.stop.p95 <= 20)
})
