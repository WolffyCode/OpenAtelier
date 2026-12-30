/** A real receipt reaches the sending window's socket, but the tab closes before its composer sees it. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { draftAttachments, draftInput, draftMessages, methods, type LayoutRecord } from '@openatelier/contracts-backend'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { configureProvider, discard } from './deployment.ts'

const open = browserPages()

type Page = Awaited<ReturnType<typeof open>>['page']

// Stop one window's edits at the socket, leaving its local changes visible over the other window's updates.
async function control(page: Page) {
  let held = false
  let paused = false
  const pending: (() => void)[] = []
  await page.routeWebSocket('**/*', socket => {
    const server = socket.connectToServer()
    const sends = new Set<string>()
    socket.onMessage(data => {
      const frame = JSON.parse(String(data))
      if (frame.type === 'oa:api.invoke' && frame.id === methods.send) sends.add(frame.key)
      if (paused && frame.type === 'oa:call' && frame.method === methods.editLayout) {
        pending.push(() => server.send(data))
      } else server.send(data)
    })
    server.onMessage(data => {
      const frame = JSON.parse(String(data))
      if (frame.type === 'oa:api.result' && sends.delete(frame.key)) held = true
      else socket.send(data)
    })
  })
  return {
    held: () => held,
    pause() { paused = true },
    blocked: () => pending.length > 0,
    resume() { paused = false; for (const send of pending.splice(0)) send() },
  }
}

async function twoWindows(t: TestContext, race = false) {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-composer-'))
  let close: (() => Promise<void>) | undefined
  t.after(async () => {
    await close?.()
    discard(root)
  })
  const { file, dataRoot, home } = configureProvider(root)
  assert.equal(realpathSync(root + '/bin/codex'), root + '/bin/codex')
  const app = await startWeb(file)
  close = () => app.close()
  writeFileSync(home + '/fixture', 'test')
  const a = await open()
  const b = await open()
  close = async () => {
    await Promise.all([a.page.close(), b.page.close()])
    await app.close()
  }
  const left = await control(a.page)
  const right = race ? await control(b.page) : undefined
  const sent: string[][] = []
  b.page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.invoke' && frame.id === methods.send) {
      sent.push(frame.input[2].attachments.map((item: { fileName: string }) => item.fileName))
    }
  }))
  const url = new URL(app.issueLaunchUrl())
  url.search = '?oa:chat'
  await a.page.goto(url.href)
  const first = a.page.locator('textarea.input')
  await first.fill('开始')
  await a.page.getByRole('button', { name: '发送', exact: true }).click()
  await a.page.getByText('fixture answer', { exact: true }).waitFor()
  await b.page.goto(app.issueLaunchUrl())
  await b.page.getByText('fixture answer', { exact: true }).waitFor()
  await a.page.getByRole('button', { name: '发送', exact: true }).waitFor()
  const restore = b.page.getByRole('button', { name: '放回输入框' })
  if (!race) {
    await first.fill('没有回执')
    await first.press('Enter')
    await t.waitFor(() => assert.ok(left.held()), { timeout: 10000 })
    await restore.waitFor()
    assert.equal(await a.page.getByRole('button', { name: '放回输入框' }).count(), 0)
  }
  const saved = () => {
    const { data } = JSON.parse(readFileSync(dataRoot + '/layout/canvas.json', 'utf8'))
    return data.records.find((r: LayoutRecord) => r.type === 'tab').state
  }
  return { a, b, first, restore, saved, home, root, sent, left, right }
}

test('甲窗发出后丢回执并关闭，乙窗发下一句、刷新仍能取回旧句', { timeout: 45000 }, async (t) => {
  const { a, b, restore, saved, home } = await twoWindows(t)
  await a.page.close()
  const second = b.page.locator('textarea.input')
  await b.page.getByRole('button', { name: '发送', exact: true }).waitFor()
  await second.fill('下一句')
  // The kept message alone also matches the state before this edit. Observe the new draft and its removal.
  await t.waitFor(() => assert.equal(draftInput(saved())?.text, '下一句'))
  await b.page.getByRole('button', { name: '发送', exact: true }).click()
  await b.page.locator('.bubble').filter({ hasText: '下一句' }).waitFor()
  await t.waitFor(() => {
    const state = saved()
    assert.equal(draftInput(state), undefined)
    assert.deepEqual(draftMessages(state).map(([, item]) => item), [{ text: '没有回执', attachments: [], step: 'sent' }])
  }, { timeout: 10000 })
  await b.page.reload()
  await restore.click()
  assert.equal(await second.inputValue(), '没有回执')
  const received = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(received.filter(r => r.method === 'turn/start').map(r => r.input[0].text), ['开始', '没有回执', '下一句'])
  assert.deepEqual([...a.errors, ...b.errors], [])
})

test('甲窗的文件还在上传，乙窗放回旧稿，只有甲窗能决定带上哪一件', { timeout: 45000 }, async (t) => {
  const { a, b, first, restore, saved, root, sent } = await twoWindows(t)
  await a.page.reload()
  await a.page.getByRole('button', { name: '放回输入框' }).waitFor()
  await first.fill('新稿')
  const second = b.page.locator('textarea.input')
  await t.waitFor(async () => assert.equal(await second.inputValue(), '新稿'))
  const files = ['说明.txt', '忽略.txt']
  const answers = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let uploaded = 0
  await a.page.route('**/files?**', async (route) => {
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    if (++uploaded === files.length) answers.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  const paths = files.map(name => root + '/' + name)
  for (const path of paths) writeFileSync(path, '示例')
  await a.page.locator('input[type=file]:not([accept])').setInputFiles(paths)
  try {
    await answers.promise
    assert.equal(await a.page.locator('.attachment-item.uploading').count(), 2)
    assert.ok(await restore.isEnabled())
    await restore.click()
    await t.waitFor(async () => assert.equal(await first.inputValue(), '没有回执'))
  } finally { release.resolve() }
  const other = a.page.locator('.detached-file')
  const offered = other.filter({ hasText: '原来那稿已经换了，说明.txt 没带上' })
  await t.waitFor(async () => {
    const done = a.page.locator('.detached-file[data-upload=ready], .attachment-item.ready')
    assert.equal(await done.count(), files.length)
  }, { timeout: 10000 })
  for (const page of [a.page, b.page]) assert.equal(await page.locator('.attachment-item').count(), 0)
  assert.equal(await offered.count(), 1)
  assert.equal(await b.page.locator('.detached-file').count(), 0)
  assert.deepEqual(draftAttachments(saved()), [])
  await other.getByRole('button', { name: '忽略 忽略.txt' }).click()
  await offered.getByRole('button', { name: '加到这一稿' }).click()
  await b.page.locator('.attachment-item.ready').waitFor()
  assert.deepEqual(await b.page.locator('.attachment-item .attachment-name').allTextContents(), ['说明.txt'])
  assert.equal(await other.count(), 0)
  assert.equal(uploaded, 2)
  assert.equal(draftInput(saved())?.text, '没有回执')
  await second.press('Enter')
  await t.waitFor(() => assert.deepEqual(sent, [['说明.txt']]))
  await t.waitFor(() => assert.ok(!draftInput(saved())))
  assert.deepEqual(draftAttachments(saved()), [])
  assert.deepEqual([...a.errors, ...b.errors], [])
})

async function sameDraft(t: TestContext) {
  const { a, b, first, saved, left, right, root } = await twoWindows(t, true)
  assert.ok(right)
  const second = b.page.locator('textarea.input')
  const until = (check: () => unknown) => t.waitFor(check, { timeout: 10000 })
  const files = (page: Page) => page.locator('.attachment-item.ready .attachment-name')
  async function add(page: Page, name: string) {
    writeFileSync(root + '/' + name, name)
    await page.locator('input[type=file]:not([accept])').setInputFiles(root + '/' + name)
    await files(page).filter({ hasText: name }).waitFor()
  }
  await first.fill('原句')
  await until(async () => assert.equal(await second.inputValue(), '原句'))
  const together = async (a: () => Promise<void>, b: () => Promise<void>, committed: () => void) => {
    left.pause()
    right.pause()
    await a()
    await b()
    await until(() => assert.ok(left.blocked() && right.blocked()))
    left.resume()
    await until(committed)
    right.resume()
  }
  return { a, b, first, second, saved, left, right, files, add, until, together }
}

test('同稿发送后乙窗的改字晚到，两次发送的回执都没到时两句仍在', { timeout: 45000 }, async (t) => {
  const { a, b, first, second, left, right, saved, files, add, until, together } = await sameDraft(t)
  await add(a.page, '合同.txt')
  await files(b.page).waitFor()
  const messages = () => draftMessages(saved()).map(([, message]) => message)
  await together(() => first.press('Enter'), () => second.fill('原句改'), () => assert.equal(messages().length, 1))
  await until(() => assert.equal(draftInput(saved())?.text, '原句改'))
  await second.press('Enter')
  await until(() => assert.ok(left.held() && right.held() && !draftInput(saved())))
  assert.equal(messages().length, 2)
  const [original, edited] = messages()
  assert.ok(original && typeof original === 'object' && !Array.isArray(original))
  assert.equal(original.text, '原句')
  assert.equal(original.step, 'sent')
  assert.ok(Array.isArray(original.attachments))
  assert.equal(original.attachments.length, 1)
  const [attachment] = original.attachments
  assert.ok(attachment && typeof attachment === 'object' && !Array.isArray(attachment))
  assert.equal(attachment.fileName, '合同.txt')
  assert.deepEqual(edited, { text: '原句改', attachments: [], step: 'sent' })
  assert.deepEqual([...a.errors, ...b.errors], [])
})

test('同一稿的两次上传同时落定，移除第一件和添加第三件也各自生效', { timeout: 45000 }, async (t) => {
  const { a, b, saved, files, add, until, together } = await sameDraft(t)
  const stored = () => draftAttachments(saved()).map(item => (item as { fileName: string }).fileName)
  const names = () => [a.page, b.page].map(page => files(page).allTextContents())
  await together(() => add(a.page, '甲.txt'), () => add(b.page, '乙.txt'), () => assert.deepEqual(stored(), ['甲.txt']))
  await until(() => assert.ok(stored().includes('乙.txt')))
  assert.deepEqual(stored(), ['甲.txt', '乙.txt'])
  await until(async () => assert.deepEqual(await Promise.all(names()), [stored(), stored()]))
  await together(() => add(a.page, '丙.txt'), () => b.page.getByRole('button', { name: '移除 甲.txt' }).click(),
    () => assert.ok(stored().includes('丙.txt')))
  await until(() => assert.ok(!stored().includes('甲.txt')))
  assert.deepEqual(stored(), ['乙.txt', '丙.txt'])
  await until(async () => assert.deepEqual(await Promise.all(names()), [stored(), stored()]))
  for (const page of [a.page, b.page]) assert.equal(await page.locator('.detached-file').count(), 0)
  assert.deepEqual([...a.errors, ...b.errors], [])
})
