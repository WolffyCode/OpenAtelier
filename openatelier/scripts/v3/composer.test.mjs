/** Built web app and real queue, with a private scripted CLI. No provider credentials or desktop dialogs. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { browserPages } from '../../../packages/oa/frontend/browser-test/lib/index.js'
import { discard } from '../../apps/web/tests/deployment.ts'
import { stage } from './chat/pair.mjs'

const open = browserPages()
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const file = Buffer.from('附件字节\n')

async function instance(t, family) {
  assert.equal(process.env.PASEO_HOME, undefined)
  const root = realpathSync(mkdtempSync('/tmp/oa-composer-'))
  const { page, errors } = await open()
  let app
  t.after(async () => {
    await page.close()
    await app?.close()
    discard(root)
    assert.deepEqual(errors, [])
  })
  const side = stage(root, family, { turns: [
    { prompt: '第一句', steps: [{ type: 'text', text: '第一轮正在执行' }, { type: 'hold' }, { type: 'text', text: '第一轮完成' }] },
  ], fallback: { steps: [{ type: 'text', text: '下一轮完成' }] } })
  side.activate()
  const { startWeb } = await import('../../apps/web/src/server.ts')
  app = await startWeb(side.file)
  const calls = []
  const results = new Map()
  page.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.result') results.set(frame.key, frame.value)
  }))
  page.on('websocket', ws => ws.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.invoke' && frame.pluginId === 'oa:chat') calls.push(frame)
  }))
  const url = new URL(app.issueLaunchUrl())
  url.search = '?oa:chat'
  page.setDefaultTimeout(15000)
  await page.goto(url.href)
  const input = page.locator('textarea.input')
  await input.fill('第一句')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('第一轮正在执行', { exact: true }).waitFor()
  await page.getByRole('button', { name: '停止', exact: true }).waitFor()
  return { ...side, page, input, calls, results }
}

for (const family of ['codex', 'claude']) {
  test(family + ' 忙时附件排队、撤回编辑、删除和轮后派发', { timeout: 60000 }, async t => {
    const { page, input, calls, root, read, home } = await instance(t, family)
    const send = text => input.fill(text).then(() => input.press('Control+Enter'))
    const rows = page.locator('.queue-row')
    const byText = text => rows.filter({ hasText: text })
    const first = root + '/图.png'
    const second = root + '/文.txt'
    writeFileSync(first, image)
    writeFileSync(second, file)
    await page.locator('input[type=file][accept]').setInputFiles(first)
    await page.locator('.attachment-item.ready').waitFor()
    await page.locator('input[type=file]:not([accept])').setInputFiles(second)
    await page.locator('.attachment-item.ready').nth(1).waitFor()
    await send('附件排队')
    await byText('附件排队').waitFor()
    await send('不要发送')
    await byText('不要发送').waitFor()
    assert.equal(await rows.count(), 2)
    await byText('附件排队').getByRole('button', { name: '编辑排队消息' }).click()
    await page.locator('.attachment-item.ready').nth(1).waitFor()
    assert.equal(await input.inputValue(), '附件排队')
    await byText('不要发送').getByRole('button', { name: '删除排队消息' }).click()
    await rows.waitFor({ state: 'hidden' })
    await input.press('Control+Enter')
    await byText('附件排队').waitFor()
    const sent = calls.filter(c => c.id === 'oa:chat.send').map(c => c.input)
    assert.equal(sent.length, 3)
    assert.equal(new Set(sent.map(args => args[2].messageId)).size, 3)
    assert.ok(sent.every(args => args[2].activeTurnBehavior === 'queue'))
    assert.deepEqual(sent[0][2].attachments.map(a => [a.fileName, a.role]), [['文.txt', undefined], ['图.png', 'image']])
    assert.deepEqual(sent[0][2].attachments, sent[2][2].attachments)
    assert.deepEqual(calls.filter(c => c.id === 'oa:queue.withdraw').map(c => c.input[1]),
      [sent[0][2].messageId, sent[1][2].messageId])
    const inputs = () => read().filter(x => x.type === 'input')
    const delivered = () => inputs().filter(x => family === 'codex' ? x.packet.method === 'turn/start' : x.packet.type === 'user')
    assert.equal(delivered().length, 1)
    writeFileSync(home + '/reply', '')
    await page.getByText('下一轮完成', { exact: true }).waitFor()
    await rows.waitFor({ state: 'hidden' })
    assert.equal(delivered().length, 2)
    const bytes = delivered()[1].attachments.map(a => a.bytes)
    assert.ok(bytes.includes(file.toString('base64')), '普通文件原字节')
    assert.ok(bytes.includes(image.toString('base64')), '图片原字节')
    assert.equal(inputs().filter(x => x.packet.method === 'turn/interrupt' || x.packet.request?.subtype === 'interrupt').length, 0)
  })
}

for (const family of ['codex', 'claude']) {
  test(family + ' 提前发按顺序接纳之前的消息，不另交取消', { timeout: 60000 }, async t => {
    const { page, input, calls, read, results } = await instance(t, family)
    const queued = page.locator('.queue-row')
    const submit = async (text, key) => {
      await input.fill(text)
      await input.press(key)
    }
    const turns = () => read().filter(x => x.type === 'input').map(x => x.packet)
    const interruptions = () => turns().filter(p => p.method === 'turn/interrupt' || p.request?.subtype === 'interrupt')
    await submit('在前', 'Control+Enter')
    await queued.waitFor()
    await submit('提前', 'Control+Enter')
    const promoted = queued.filter({ hasText: '提前' })
    await promoted.waitFor()
    if (family === 'codex') {
      await submit('留下', 'Control+Enter')
      await queued.filter({ hasText: '留下' }).waitFor()
    }
    await promoted.getByRole('button', { name: '插话发送' }).click()
    const sent = () => calls.filter(c => c.id === 'oa:chat.send')
    await t.waitFor(() => assert.equal(calls.filter(c => c.id === 'oa:queue.promote').length, 1), { timeout: 10000 })
    const promote = calls.find(c => c.id === 'oa:queue.promote')
    await t.waitFor(() => assert.ok(results.has(promote.key)), { timeout: 10000 })
    assert.equal(results.get(promote.key).promoted, true)
    assert.deepEqual(results.get(promote.key).dispatchedIds, sent().slice(0, 2).map(c => c.input[2].messageId))
    assert.deepEqual(promote.input, [sent()[1].input[0], sent()[1].input[2].messageId, 'steer'])
    assert.equal(calls.filter(c => c.id === 'oa:chat.cancel').length, 0)
    assert.equal(interruptions().length, 0)
    if (family === 'codex') {
      await promoted.waitFor({ state: 'hidden' })
      await submit('补充', 'Enter')
      const steers = () => turns().filter(p => p.method === 'turn/steer')
      await t.waitFor(() => assert.equal(steers().length, 2), { timeout: 10000 })
      assert.equal(steers()[0].params.expectedTurnId, steers()[1].params.expectedTurnId)
      assert.equal(sent()[3].input[2].activeTurnBehavior, 'steer')
      assert.equal(interruptions().length, 0)
      assert.equal(await queued.count(), 1)
      await input.press('Escape')
      await page.getByText('停着，发一句就接着发', { exact: true }).waitFor()
      assert.equal(await queued.count(), 1)
      assert.equal(calls.filter(c => c.id === 'oa:chat.cancel').length, 1)
      assert.equal(interruptions().length, 1)
    } else {
      await t.waitFor(() => assert.ok(turns().filter(p => p.type === 'user').length >= 2), { timeout: 10000 })
      assert.equal(interruptions().length, 0)
    }
  })
}
