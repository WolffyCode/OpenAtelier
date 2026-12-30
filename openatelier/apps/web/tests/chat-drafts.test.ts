/** Unsettled messages against the real queue and creation receipts, with replies lost on their way to the page. */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { processes, signal } from '@openatelier/backend-core-guard'
import { methods, type Args, type LayoutRecord } from '@openatelier/contracts-backend'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { configureProvider, discard } from './deployment.ts'

type Page = Awaited<ReturnType<ReturnType<typeof browserPages>>>['page']
type Reply = { value: Record<string, unknown>; deliver(): void }
type Entry = { type: string; packet?: { method?: string; params: { threadId: string; input: { text?: string }[] } } }
type Call = { id: string; input: { idempotencyKey?: string }[] }
const open = browserPages()
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** Hold replies after execution, or delay a creation before it reaches the backend. */
async function intercept(page: Page, direct: boolean) {
  const gate = { delayCreate: false, delayed: [] as Args<typeof methods.create>[], absent: [] as string[],
    hold: '', drop: () => {}, replies: [] as Reply[], calls: [] as Call[] }
  if (direct) return gate
  await page.routeWebSocket('**/*', (socket) => {
    const server = socket.connectToServer()
    gate.drop = () => { void socket.close({ code: 1001 }) }
    const methodOf = new Map<string, string>()
    const queries = new Map<string, string>()
    socket.onMessage((data) => {
      const frame = JSON.parse(String(data))
      if (frame.type === 'oa:api.invoke') {
        methodOf.set(frame.key, frame.id)
        gate.calls.push(frame)
        if (gate.delayCreate && frame.id === methods.create) {
          gate.delayed.push(frame.input)
          return
        }
      }
      if (frame.type === 'oa:stream.open' && frame.method === methods.watchCreation) {
        queries.set(frame.subscriptionId, frame.args[0].idempotencyKey)
      }
      server.send(data)
    })
    server.onMessage((data) => {
      const frame = JSON.parse(String(data))
      const key = queries.get(frame.subscriptionId)
      if (key && frame.type === 'oa:stream.item' && frame.item.value === null) gate.absent.push(key)
      const isHeld = gate.hold && frame.type === 'oa:api.result' && methodOf.get(frame.key) === gate.hold
      if (isHeld) gate.replies.push({ value: frame.value, deliver: () => socket.send(data) })
      else socket.send(data)
    })
  })
  return gate
}

/**
 * Every creation the backend received. The browser's own notice of a sent frame can be lost with the page
 * that sent it, when that page is already being replaced.
 */
function creationsReceived(t: TestContext) {
  const calls: Call[] = []
  const emit = EventEmitter.prototype.emit
  t.after(() => { EventEmitter.prototype.emit = emit })
  EventEmitter.prototype.emit = function (name, ...args) {
    const [data, isBinary] = args
    // The receiver inside a socket announces the same message first, but has no state of a connection.
    if (name === 'message' && isBinary === false && 'readyState' in this) {
      const frame = JSON.parse(String(data))
      const isCreation = frame.id === methods.create || frame.id === methods.createWorkspace
      if (frame.type === 'oa:api.invoke' && isCreation) calls.push(frame)
    }
    return emit.call(this, name, ...args)
  }
  return calls
}

async function instance(t: TestContext) {
  const creates = creationsReceived(t)
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-drafts-'))
  const { file, dataRoot, home } = configureProvider(root)
  writeFileSync(root + '/bin/codex.json', JSON.stringify({ family: 'codex', model: 'fixture', home, trace: true, filesRoot: root,
    turns: [{ prompt: '带图首发', ackMs: 850, steps: [{ type: 'text', text: '已收到图' }] },
      { prompt: '创建中关掉', ackMs: 5000, steps: [{ type: 'text', text: '已收到图' }] },
      { prompt: '画一张', steps: [{ type: 'draw' }, { type: 'text', text: '画好了\n\n![结果](结果.png)' }] }, { prompt: '开始', steps: [{ type: 'text', text: '正在执行' }, { type: 'hold' }] },
      { prompt: '慢慢说', steps: [{ type: 'text', ms: 8, chunks: Array.from({ length: 1600 }, (_, i) => '字' + i + (i % 9 ? '，' : '。\n\n')) }] }],
    fallback: { steps: [{ type: 'text', text: '收到' }] } }))
  let app = await startWeb(file)
  const pages: Page[] = []
  t.after(async () => {
    await Promise.all(pages.map(page => page.close()))
    await app.close()
    discard(root)
  })
  async function view(search = '', direct = false) {
    const { page } = await open()
    pages.push(page)
    page.setDefaultTimeout(15000)
    const gate = await intercept(page, direct)
    const url = new URL(app.issueLaunchUrl())
    if (search) url.search = search
    await page.goto(url.href)
    const input = page.locator('textarea.input')
    await input.waitFor()
    const row = (text: string) => page.locator('.queue-row').filter({ hasText: text })
    return { page, gate, input, row, restore: page.getByRole('button', { name: '放回输入框' }),
      failure: page.locator('.outgoing .assistant'), retry: page.getByRole('button', { name: '重试第一句' }),
      edit: (text: string) => row(text).getByRole('button', { name: '编辑排队消息' }).click(),
      async queue(text: string) {
        await input.fill(text)
        await input.press('Control+Enter')
      } }
  }
  const layout = dataRoot + '/layout/canvas.json'
  function messages(): { text: string; step: string }[] {
    const { records } = JSON.parse(readFileSync(layout, 'utf8')).data
    const { state = {} } = records.find((record: LayoutRecord) => record.type === 'tab')
    return Object.entries<{ text: string; step: string }>(state).filter(([key]) => key.startsWith('message:'))
      .map(([, { text, step }]) => ({ text, step }))
  }
  /** The conversations that were given this text to work on. */
  function received(text: string) {
    if (!existsSync(home + '/cli.jsonl')) return []
    const entries: Entry[] = readFileSync(home + '/cli.jsonl', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    return entries.flatMap(({ type, packet }) => type === 'input' && packet?.method === 'turn/start' &&
      packet.params.input.some(item => item.text === text) ? [packet.params.threadId] : [])
  }
  return { root, home, layout, view, messages, received, creates, address: () => app.issueLaunchUrl(),
    stop: () => app.close(),
    async start() { app = await startWeb(file) } }
}

/** Two windows on a conversation whose turn does not end. */
async function busy(t: TestContext) {
  const host = await instance(t)
  const a = await host.view('?oa:chat')
  await a.input.fill('开始')
  await a.page.getByRole('button', { name: '发送', exact: true }).click()
  await a.page.getByText('正在执行', { exact: true }).waitFor()
  const b = await host.view()
  for (const { page } of [a, b]) await page.getByRole('button', { name: '停止', exact: true }).waitFor()
  const until = (check: () => unknown) => t.waitFor(check, { timeout: 10000 })
  return { ...host, a, b, until }
}

test('没登记过的目录，第一句丢了回执又重启后台，自动接回同一段对话，只执行一次', { timeout: 60000 }, async (t) => {
  const { view, home, received, stop, start, messages } = await instance(t)
  const first = await view('?oa:chat')
  mkdirSync(home + '/fresh')
  await first.page.locator('.composer.draft .location').click()
  await first.page.getByPlaceholder('搜索目录').fill('fresh')
  await first.page.getByRole('button', { name: 'fresh', exact: true }).click()
  first.gate.hold = methods.createWorkspace
  await first.input.fill('只做一次')
  await first.page.getByRole('button', { name: '发送', exact: true }).click()
  await t.waitFor(() => assert.equal(first.gate.replies.length, 1), { timeout: 15000 })
  await t.waitFor(() => assert.equal(received('只做一次').length, 1), { timeout: 10000 })
  await t.waitFor(() => assert.deepEqual(messages(), [{ text: '只做一次', step: 'sent' }]), { timeout: 10000 })
  const created = first.gate.replies[0]!.value.agent as { id: string }
  await first.page.close()
  await stop()
  await start()

  const second = await view()
  await second.page.getByText('收到', { exact: true }).waitFor()
  await t.waitFor(() => assert.equal(new URL(second.page.url()).searchParams.get('oa:agent'), created.id), { timeout: 15000 })
  const creations = (gate: typeof first.gate) => gate.calls.filter(({ id }) => id === methods.createWorkspace || id === methods.create)
  assert.equal(creations(first.gate).length, 1)
  assert.deepEqual(creations(second.gate), [])
  assert.equal(received('只做一次').length, 1)
  await t.waitFor(() => assert.deepEqual(messages(), []), { timeout: 10000 })
})

test('两个窗口各排一句，先后收到回执都只结自己那句，结完不剩旧稿', { timeout: 60000 }, async (t) => {
  const { a, b, until, messages } = await busy(t)
  a.gate.hold = b.gate.hold = methods.send
  await a.queue('同一句')
  await until(() => assert.equal(a.gate.replies[0]?.value.deliveryStatus, 'queued'))
  await b.restore.waitFor()
  await b.queue('同一句')
  await until(() => assert.equal(b.gate.replies[0]?.value.deliveryStatus, 'queued'))
  await until(() => assert.equal(messages().length, 2))
  a.gate.replies[0]!.deliver()
  await until(() => assert.equal(messages().length, 1))
  await a.restore.waitFor()
  b.gate.replies[0]!.deliver()
  await until(() => assert.deepEqual(messages(), []))
  await a.page.reload()
  await a.row('同一句').nth(1).waitFor()
  assert.equal(await a.restore.count(), 0)
})

test('点编辑已撤下但没有回执，刷新后原文和文件还在，放回再排只有一份', { timeout: 60000 }, async (t) => {
  const { a, root, until, messages } = await busy(t)
  const path = root + '/说明.txt'
  writeFileSync(path, '附件字节')
  await a.page.locator('input[type=file]:not([accept])').setInputFiles(path)
  await a.page.locator('.attachment-item.ready').waitFor()
  await a.queue('带文件的')
  await a.row('带文件的').waitFor()
  await until(() => assert.deepEqual(messages(), []))
  a.gate.hold = methods.withdrawQueued
  await a.edit('带文件的')
  await until(() => assert.equal(a.gate.replies[0]?.value.withdrawn, true))
  await a.page.reload()
  a.gate.hold = ''
  await a.page.getByText('没确认 · 带文件的', { exact: false }).waitFor()
  assert.deepEqual([await a.input.inputValue(), await a.page.locator('.queue-row').count()], ['', 0])
  await a.restore.click()
  assert.equal(await a.input.inputValue(), '带文件的')
  assert.equal(await a.page.locator('.attachment-item.ready').count(), 1)
  await a.input.press('Control+Enter')
  await a.row('带文件的').locator('.queue-file').waitFor()
  await until(() => assert.deepEqual(messages(), []))
  assert.equal(await a.page.locator('.queue-row').count(), 1)
})

test('两个窗口各编辑一条，都撤下以后两份都找得回来', { timeout: 60000 }, async (t) => {
  const { a, b, until, messages } = await busy(t)
  for (const text of ['第一条', '第二条']) {
    await a.queue(text)
    await b.row(text).waitFor()
    await until(() => assert.deepEqual(messages(), []))
  }
  a.gate.hold = b.gate.hold = methods.withdrawQueued
  await Promise.all([a.edit('第一条'), b.edit('第二条')])
  await until(() => { for (const { gate } of [a, b]) assert.equal(gate.replies[0]?.value.withdrawn, true) })
  for (const { gate } of [a, b]) gate.replies[0]!.deliver()
  await until(() => assert.ok(messages().every(({ step }) => step !== 'withdrawing')))
  await a.page.reload()
  await a.page.getByRole('button', { name: '停止', exact: true }).waitFor()
  // What is not in the input is offered next to it. Putting it back trades places, so neither is lost on the way.
  async function found() {
    const typed = (await a.input.inputValue()).split('\n').filter(Boolean)
    return [...typed, ...messages().map(({ text }) => text)].sort()
  }
  assert.deepEqual(await found(), ['第一条', '第二条'])
  if (await a.restore.count()) {
    await a.restore.click()
    await until(async () => assert.deepEqual(await found(), ['第一条', '第二条']))
  }
  assert.equal(await a.page.locator('.queue-row').count(), 0)
})

test('文件没传完时不能放回旧稿，传完再换，文件留在新句上', { timeout: 60000 }, async (t) => {
  const { a, b, root, until, messages } = await busy(t)
  a.gate.hold = methods.send
  await a.queue('旧句')
  await b.restore.waitFor()
  await a.page.close()
  await b.input.fill('新句')
  const path = root + '/新.txt'
  writeFileSync(path, '新文件')
  const gate = Promise.withResolvers<void>()
  await b.page.route('**/files?**', async (route) => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  await b.page.locator('input[type=file]:not([accept])').setInputFiles(path)
  await b.page.locator('.attachment-item.uploading').waitFor()
  assert.ok(await b.restore.isDisabled())
  gate.resolve()
  await b.page.locator('.attachment-item.ready').waitFor()
  await b.restore.click()
  assert.deepEqual([await b.input.inputValue(), await b.page.locator('.attachment-item').count()], ['旧句', 0])
  await until(() => assert.deepEqual(messages(), [{ text: '新句', step: 'unsent' }]))
  assert.equal(await b.page.locator('.saved-attachments').innerText(), '新.txt')
})

test('0.6.0 存下的草稿不挡整个画布，也不挡那张卡', { timeout: 60000 }, async (t) => {
  const { view, layout, stop, start } = await instance(t)
  const first = await view('?oa:chat')
  await first.input.fill('在写的')
  await t.waitFor(() => assert.match(readFileSync(layout, 'utf8'), /在写的/), { timeout: 10000 })
  await first.page.close()
  await stop()
  const { data } = JSON.parse(readFileSync(layout, 'utf8'))
  const tab = data.records.find((record: LayoutRecord) => record.type === 'tab')
  Object.assign(tab.state, { pending: '待确认', unsent: { text: '没送出', attachments: [] } })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(data)))
  writeFileSync(layout, JSON.stringify({ checksum: Buffer.from(digest).toString('hex'), data }))
  await start()
  const second = await view()
  assert.equal(await second.input.inputValue(), '在写的')
  await second.input.fill('接着写')
  await second.page.getByRole('button', { name: '发送', exact: true }).click()
  await second.page.getByText('收到', { exact: true }).waitFor()
})

test('带图的排队句在没有原文件的窗口里撤回编辑，图马上看得到，刷新后还在，文件没了就写明', { timeout: 60000 }, async (t) => {
  const { a, b, root, layout, until } = await busy(t)
  const path = root + '/图.png'
  writeFileSync(path, png)
  await a.page.locator('input[type=file][accept]').setInputFiles(path)
  await a.page.locator('.attachment-item.ready').waitFor()
  await a.queue('带图的')
  await b.row('带图的').waitFor()
  await b.edit('带图的')
  const picture = b.page.locator('.attachment-list canvas')
  await picture.waitFor()
  assert.equal(await b.input.inputValue(), '带图的')
  const stored = () => /"path":"([^"]+\/uploads\/[^"]+)"/.exec(readFileSync(layout, 'utf8'))?.[1]
  await until(() => assert.ok(stored()))
  await b.page.reload()
  await picture.waitFor()
  rmSync(stored()!)
  await b.page.reload()
  await b.page.getByText('图片不在了', { exact: true }).waitFor()
  assert.equal(await b.input.inputValue(), '带图的')
  assert.equal(await b.page.getByRole('button', { name: '移除 图.png' }).count(), 1)
})

test('发过的图和回复里画的图在两个窗口、刷新后都看得到，点开放大', { timeout: 60000 }, async (t) => {
  const { root, view } = await instance(t)
  const a = await view('?oa:chat')
  const path = root + '/图.png'
  // Any picture of some size will do.
  const sizeable = await a.page.screenshot()
  writeFileSync(path, sizeable)
  writeFileSync(root + '/work/结果.png', sizeable)
  await a.page.locator('input[type=file][accept]').setInputFiles(path)
  await a.page.locator('.attachment-item.ready').waitFor()
  await a.input.fill('画一张')
  await a.page.getByRole('button', { name: '发送', exact: true }).click()
  await a.page.getByText('画好了', { exact: true }).waitFor()
  const b = await view()
  // Only what is in or near view is drawn, so each is looked at in turn.
  async function check({ page }: typeof a) {
    const inReply = page.locator('.detail-image')
    await t.waitFor(async () => assert.equal(await inReply.count(), 3), { timeout: 10000 })
    for (const picture of [inReply.nth(2), inReply.nth(1), inReply.nth(0), page.locator('.sent-picture')]) {
      await picture.scrollIntoViewIfNeeded()
      await picture.locator('canvas').waitFor()
    }
    await inReply.nth(2).scrollIntoViewIfNeeded()
    await t.waitFor(async () => assert.ok((await inReply.nth(2).locator('canvas').boundingBox())!.width > 200), { timeout: 10000 })
  }
  await check(a)
  await check(b)
  await a.page.reload()
  await check(a)
  await a.page.getByRole('button', { name: '预览 图.png' }).click()
  await a.page.locator('dialog canvas').waitFor()
})

test('图滚回来还在重读时点开，放大窗留着，关掉后焦点还在图上', { timeout: 60000 }, async (t) => {
  const { root, view } = await instance(t)
  const { page, input } = await view('?oa:chat', true)
  const path = root + '/图.png'
  const sizeable = await page.screenshot()
  writeFileSync(path, sizeable)
  writeFileSync(root + '/work/结果.png', sizeable)
  await page.locator('input[type=file][accept]').setInputFiles(path)
  await page.locator('.attachment-item.ready').waitFor()
  await input.fill('画一张')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('画好了', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('画好了', { exact: true }).waitFor()
  const sent = page.locator('.sent-picture')
  await page.locator('.detail-image').last().locator('canvas').waitFor()
  const box = (await page.locator('.transcript').boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await sent.scrollIntoViewIfNeeded()
  await t.waitFor(async () => assert.ok(await sent.evaluate(node => {
    const viewport = node.closest('.transcript')!.getBoundingClientRect()
    const image = node.getBoundingClientRect()
    return image.top >= viewport.top && image.bottom <= viewport.bottom
  })))
  await sent.locator('canvas').waitFor()
  const thumbnail = sent.locator('.attachment-image > canvas')
  const width = () => thumbnail.evaluate(canvas => (canvas as HTMLCanvasElement).width)
  async function checkPicture() {
    await t.waitFor(async () => assert.ok(await width() > 0), { timeout: 10000 })
    assert.ok(await thumbnail.evaluate(node => {
      const canvas = node as HTMLCanvasElement
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((value, index) => index % 4 === 3 && value > 0)
    }), '缩略图应有非透明像素')
  }
  await checkPicture()
  await page.locator('.transcript').evaluate((node) => { node.scrollTop = node.scrollHeight })
  await t.waitFor(async () => assert.equal(await width(), 0), { timeout: 10000 })

  const held: { url: string; release(): Promise<void> }[] = []
  await page.route('**/files?**', (route) => { held.push({ url: route.request().url(), release: () => route.continue() }) })
  await page.mouse.wheel(0, -5000)
  const picture = page.getByRole('button', { name: '预览 图.png' })
  await picture.click()
  // Others come back into view with it. The one that is opened is asked for twice, first as the small one.
  const ofOpened = () => held.filter(({ url }) => held.filter(other => other.url === url).length === 2)
  await t.waitFor(() => assert.equal(ofOpened().length, 2), { timeout: 10000 })
  const [small, large] = ofOpened()
  await small!.release()
  await checkPicture()
  assert.equal(await page.locator('dialog[open]').count(), 1)
  await large!.release()
  await page.locator('dialog canvas').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.ok(await picture.evaluate(node => (node.getRootNode() as ShadowRoot).activeElement === node))
})

test('读图时断了，连上以后或网络恢复，看得见的图自己补上', { timeout: 60000 }, async (t) => {
  const { root, view } = await instance(t)
  const { page, input, gate } = await view('?oa:chat')
  writeFileSync(root + '/work/结果.png', await page.screenshot())
  let isCut = true
  let failures = 0
  page.on('requestfailed', () => { failures++ })
  await page.route('**/files?**', route => isCut ? route.abort() : route.continue())
  async function goOffline() {
    await page.context().setOffline(true)
    await page.context().setOffline(false)
  }
  for (const [count, comeBack] of [[1, () => { gate.drop() }], [2, goOffline]] as const) {
    isCut = true
    failures = 0
    await input.fill('画一张')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await t.waitFor(async () => assert.equal(await page.getByText('画好了', { exact: true }).count(), count), { timeout: 15000 })
    await t.waitFor(() => assert.ok(failures >= 3), { timeout: 10000 })
    const result = page.locator('.detail-image').last()
    assert.equal(await result.locator('canvas').count(), 0)
    isCut = false
    await comeBack()
    await result.locator('canvas').waitFor()
  }
})

test('正在出字时切走页签再切回来，停在长回复里的还在原处，写完了也一样，停在底部的接着跟', { timeout: 60000 }, async (t) => {
  const { view } = await instance(t)
  const { page, input } = await view('?oa:chat')
  await input.fill('慢慢说')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const thread = await page.locator('.transcript').elementHandle()
  const written = (count: number) => t.waitFor(async () =>
    assert.ok(await thread!.evaluate((node, text) => node.textContent!.includes(text), '字' + count + '，')), { timeout: 15000 })
  const toEnd = () => thread!.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)
  const tabs = page.locator('[role=tab]')
  async function leaveUntil(count: number) {
    await tabs.last().click()
    await page.locator('.transcript').waitFor({ state: 'hidden' })
    await written(count)
    await tabs.first().click()
    await page.locator('.transcript').waitFor()
  }
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await t.waitFor(async () => assert.equal(await tabs.count(), 2), { timeout: 10000 })
  await tabs.first().click()

  await written(400)
  const box = (await page.locator('.transcript').boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.wheel(0, -500)
  await page.getByRole('button', { name: '回到底部' }).waitFor()
  // The line that is read, by its words, as the reply around it is drawn again.
  const place = (text?: string) => thread!.evaluate((node, text) => {
    const { top } = node.getBoundingClientRect()
    const line = [...node.querySelectorAll('.markdown p')].find(p => text ? p.textContent === text : p.getBoundingClientRect().top >= top)!
    return { text: line.textContent!, top: line.getBoundingClientRect().top - top }
  }, text)
  let before = await place()
  const settled = () => t.waitFor(async () => {
    const last = before
    before = await place()
    assert.deepEqual(before, last)
  }, { timeout: 10000 })
  await settled()
  await leaveUntil(700)
  await t.waitFor(async () => assert.ok(Math.abs((await place(before.text)).top - before.top) <= 1), { timeout: 5000 })

  await page.getByRole('button', { name: '回到底部' }).click()
  await leaveUntil(1000)
  await t.waitFor(async () => assert.ok(await toEnd() <= 1), { timeout: 5000 })
  await written(1150)
  await t.waitFor(async () => assert.ok(await toEnd() <= 1), { timeout: 5000 })

  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.wheel(0, -500)
  await page.getByRole('button', { name: '回到底部' }).waitFor()
  await settled()
  // The line above it comes while the tab is left.
  assert.equal(await page.locator('.summary').count(), 0)
  await leaveUntil(1598)
  await page.locator('.summary').waitFor({ state: 'attached' })
  await t.waitFor(async () => assert.ok(Math.abs((await place(before.text)).top - before.top) <= 1), { timeout: 5000 })
  await page.getByRole('button', { name: '回到底部' }).click()
  await t.waitFor(async () => assert.ok(await toEnd() <= 1), { timeout: 5000 })
})

test('边出字边放大、还原、拖宽、拖窄卡片，再刷新，都停在读到的那个字', { timeout: 60000 }, async (t) => {
  const { view } = await instance(t)
  const { page, input } = await view('?oa:chat')
  await input.fill('慢慢说')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const thread = page.locator('.transcript')
  await t.waitFor(async () => assert.match((await thread.textContent())!, /字500，/), { timeout: 15000 })
  const box = (await thread.boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.wheel(0, -500)
  await page.getByRole('button', { name: '回到底部' }).waitFor()
  await page.waitForTimeout(500)
  /** The height of the line with this word, or the first word in view and its height. */
  const place = (word?: string) => thread.evaluate((node, word) => {
    const { top } = node.getBoundingClientRect()
    const range = document.createRange()
    for (const paragraph of node.querySelectorAll('.markdown p')) {
      const text = paragraph.firstChild as Text
      for (const { 0: found, index } of text.data.matchAll(/字\d+/g)) {
        if (word && found !== word) continue
        range.setStart(text, index)
        range.setEnd(text, index + 1)
        const line = range.getClientRects()[0]!
        if (word || line.top >= top) return { word: found, top: line.top - top }
      }
    }
    throw new Error('没有这个字：' + word)
  }, word)
  const before = await place()
  const width = async () => (await thread.boundingBox())!.width
  const stays = async (how: string, isChanged: (width: number) => boolean) => {
    await t.waitFor(async () => assert.ok(isChanged(await width()), how), { timeout: 5000 })
    await page.waitForTimeout(400)
    const { top } = await place(before.word)
    // The word can now be anywhere in its line, but its line is the first in view or right below it.
    assert.ok(Math.abs(top - before.top) <= 24, how + ' ' + JSON.stringify({ before, top }))
  }
  const start = await width()
  const head = page.locator('.head').first()
  const maximize = async () => {
    const { width, height } = (await head.boundingBox())!
    await head.dblclick({ position: { x: width * 0.7, y: height / 2 } })
  }
  await maximize()
  await stays('放大', now => now > start * 1.3)
  await maximize()
  await stays('还原', now => Math.abs(now - start) < 1)
  async function drag(by: number) {
    const edge = (await page.locator('.resize[data-edge=e]').first().boundingBox())!
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
    await page.mouse.down()
    await page.mouse.move(edge.x + by, edge.y + edge.height / 2, { steps: 12 })
    await page.mouse.up()
  }
  await drag(200)
  await stays('拖宽', now => now > start + 100)
  await drag(-280)
  await stays('拖窄', now => now < start)
  await page.reload()
  await thread.waitFor()
  await stays('刷新', now => now < start)
})

test('开着大图时切走页签、把卡移出屏幕、关掉页签，大图都不留下，键盘照常', { timeout: 60000 }, async (t) => {
  const { root, view } = await instance(t)
  const { page, input } = await view('?oa:chat')
  writeFileSync(root + '/work/结果.png', await page.screenshot())
  await input.fill('画一张')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('画好了', { exact: true }).waitFor()
  const dialog = page.locator('dialog')
  const tabs = page.locator('[role=tab]')
  const until = (check: () => Promise<void>) => t.waitFor(check, { timeout: 10000 })
  async function enlarge() {
    await page.locator('.detail-image').last().locator('button').click()
    await page.locator('dialog:modal canvas').waitFor()
  }

  await enlarge()
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await until(async () => assert.equal(await tabs.count(), 2))
  assert.equal(await dialog.count(), 0)
  await tabs.first().click()
  await input.waitFor()
  assert.equal(await dialog.count(), 0)
  await page.keyboard.type('接着写')
  assert.equal(await input.inputValue(), '接着写')
  await enlarge()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  await enlarge()
  const left = async () => (await page.locator('.oa-chat').boundingBox())?.x ?? -Infinity
  const start = await left()
  await until(async () => {
    await page.keyboard.press('Shift+Meta+ArrowRight')
    assert.equal(await dialog.count(), 0)
  })
  await until(async () => {
    if (await left() < start) await page.keyboard.press('Shift+Meta+ArrowLeft')
    assert.ok(await left() >= start)
  })
  assert.equal(await dialog.count(), 0)

  // A draft would be asked about first.
  await input.fill('')
  await enlarge()
  await page.keyboard.press('Alt+Shift+Meta+KeyW')
  await page.locator('.oa-chat').waitFor({ state: 'detached' })
  assert.equal(await dialog.count(), 0)
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await until(async () => assert.equal(await tabs.count(), 2))
})

async function firstPicture(t: TestContext, text: string) {
  const host = await instance(t)
  const { page, input } = await host.view('?oa:chat', true)
  const path = host.root + '/图.png'
  writeFileSync(path, png)
  await page.locator('input[type=file][accept]').setInputFiles(path)
  await page.locator('.attachment-item.ready').waitFor()
  await input.fill(text)
  const send = page.getByRole('button', { name: '发送', exact: true })
  await t.waitFor(async () => assert.ok(await send.isEnabled()), { timeout: 10000 })
  return { ...host, page, send }
}

for (const delay of [0, 30, 60, 160, 240, 400, '收到回执'] as const) {
  test('带图首句刷新后只核对，不补发 ' + delay, { timeout: 30000 }, async (t) => {
    const text = '带图首发'
    const { page, send, received, creates, messages } = await firstPicture(t, text)
    page.on('dialog', dialog => dialog.accept())
    if (typeof delay === 'number') {
      await send.evaluate((button, ms) => {
        button.addEventListener('click', () => setTimeout(() => location.reload(), ms), { capture: true, once: true })
      }, delay)
      const loaded = page.waitForEvent('load')
      await send.click()
      await loaded
    } else {
      await send.click()
      await page.getByText('已收到图', { exact: true }).waitFor()
      await page.reload()
    }
    // The previous document can still submit during beforeunload. Check which outcome was actually restored.
    const answer = page.getByText('已收到图', { exact: true })
    const editor = page.locator('textarea.input')
    const retry = page.getByRole('button', { name: '重试第一句' })
    await t.waitFor(async () => assert.ok(await answer.isVisible() || await retry.isVisible() || await editor.inputValue() === text), { timeout: 15000 })
    if (!await answer.isVisible()) {
      assert.deepEqual(received(text), [])
      assert.deepEqual(creates, [])
      if (await editor.inputValue() === text) {
        // The page was gone before it took the message out of the input.
        await page.getByRole('button', { name: '移除 图.png' }).waitFor()
        assert.equal(await retry.count(), 0)
        await t.waitFor(() => assert.deepEqual(messages(), []))
        return
      }
      assert.equal(await editor.inputValue(), '')
      assert.equal(await page.locator('.userRow .bubble').textContent(), text)
      assert.equal(await page.locator('.userRow .sent-files').textContent(), '图.png')
      await t.waitFor(() => assert.deepEqual(messages(), [{ text, step: 'failed' }]))
      await retry.click()
    }
    await page.getByText('已收到图', { exact: true }).waitFor()
    await page.locator('.sent-picture canvas').waitFor()
    assert.equal(await page.locator('.userRow').count(), 1)
    assert.equal(await page.getByText('没确认', { exact: false }).count(), 0)
    assert.equal(creates.length, 1)
    assert.equal(received(text).length, 1)
    await t.waitFor(() => assert.deepEqual(messages(), []))
  })
}

test('带图首句在创建途中停掉对话服务，重启后两个窗口接回原对话，只实收一次', { timeout: 45000 }, async (t) => {
  const text = '创建中关掉'
  const { page, send, view, stop, start, messages, received, creates, layout } = await firstPicture(t, text)
  await send.click()
  await t.waitFor(() => assert.equal(received(text).length, 1), { timeout: 15000 })
  const original = received(text)
  await page.close()
  assert.deepEqual(messages(), [{ text, step: 'sent' }])
  await stop()
  await start()
  const windows = await Promise.all([view('', true), view('', true)])
  for (const { page } of windows) {
    await page.locator('.sent-picture canvas').waitFor()
    assert.equal(await page.locator('.userRow .bubble').textContent(), text)
    assert.equal(await page.locator('.userRow').count(), 1)
  }
  await t.waitFor(() => assert.deepEqual(messages(), []))
  const { records } = JSON.parse(readFileSync(layout, 'utf8')).data
  const tabs = records.filter((record: LayoutRecord) => record.type === 'tab')
  assert.equal(tabs.length, 1)
  assert.ok(tabs[0].target?.agentId)
  for (const item of windows) assert.equal(new URL(item.page.url()).searchParams.get('oa:agent'), tabs[0].target.agentId)
  assert.deepEqual(received(text), original)
  assert.equal(creates.length, 1)
})

for (const reject of [false, true]) {
  test('发首句的窗口关掉，另一窗不刷新也能' + (reject ? '看到被拒绝的那句和原因，刷新后还在' : '接回原对话'), { timeout: 45000 }, async t => {
    const text = '带图首发'
    const { page, send, view, received, creates, messages, home, layout } = await firstPicture(t, text)
    const other = await view('', true)
    await t.waitFor(async () => assert.equal(await other.input.inputValue(), text))
    writeFileSync(home + '/hold-initialize', '')
    try {
      await send.click()
      await t.waitFor(() => assert.ok(existsSync(home + '/starting')), { timeout: 15000 })
      await page.close()
      if (reject) writeFileSync(home + '/reject-initialize', '')
    } finally { rmSync(home + '/hold-initialize', { force: true }) }
    if (reject) {
      for (const reason of ['无法创建这段对话', '消息未送达，请核对后重试。']) {
        await other.failure.filter({ hasText: reason }).waitFor()
        assert.equal(await other.input.inputValue(), '')
        assert.equal(await other.page.locator('.userRow .bubble').textContent(), text)
        assert.equal(await other.page.locator('.userRow .sent-files').textContent(), '图.png')
        assert.equal(await other.page.locator('.hello').isVisible(), false)
        await other.page.locator('.cardTab', { hasText: text }).waitFor()
        await t.waitFor(() => assert.deepEqual(messages(), [{ text, step: 'failed' }]))
        assert.doesNotMatch(readFileSync(layout, 'utf8'), /无法创建/)
        await other.page.reload()
      }
      await other.page.getByRole('button', { name: '去掉', exact: true }).click()
      await other.page.locator('.hello').waitFor()
      assert.deepEqual(received(text), [])
    } else {
      await other.page.locator('.userRow .bubble').waitFor()
      await other.page.getByText('已收到图', { exact: true }).waitFor()
      await other.page.locator('.sent-picture canvas').waitFor()
      assert.equal(await other.page.locator('.userRow').count(), 1)
      assert.equal(received(text).length, 1)
    }
    await t.waitFor(() => assert.deepEqual(messages(), []))
    const tabs = JSON.parse(readFileSync(layout, 'utf8')).data.records.filter((record: LayoutRecord) => record.type === 'tab')
    assert.equal(tabs.length, 1)
    assert.equal(!!tabs[0].target, !reject)
    assert.equal(creates.length, 1)
  })
}

test('创建时停掉后台，结果不明且确认对话不存在，放回后原样发送只收到一次', { timeout: 45000 }, async t => {
  const text = '带图首发'
  const { page, send, view, received, creates, stop, start, home } = await firstPicture(t, text)
  writeFileSync(home + '/hold-thread', '')
  try {
    await send.click()
    await t.waitFor(() => assert.ok(existsSync(home + '/starting')), { timeout: 15000 })
    await page.close()
    await stop()
  } finally { rmSync(home + '/hold-thread', { force: true }) }
  await start()
  const again = await view('', true)
  await again.page.getByText('没确认送到', { exact: false }).waitFor()
  assert.deepEqual(received(text), [])
  await again.restore.click()
  assert.equal(await again.input.inputValue(), text)
  await again.page.getByRole('button', { name: '移除 图.png' }).waitFor()
  await again.page.getByRole('button', { name: '发送', exact: true }).click()
  await again.page.getByText('已收到图', { exact: true }).waitFor()
  assert.deepEqual(creates.map(call => call.id), [methods.create, methods.create])
  assert.notEqual(creates[0]!.input[0]!.idempotencyKey, creates[1]!.input[0]!.idempotencyKey)
  assert.equal(received(text).length, 1)
})

test('甲窗首句没到后台，乙窗查空后两窗同时刷新再发，旧请求迟到也只执行一次', { timeout: 45000 }, async t => {
  const { view, messages, received, address, root } = await instance(t)
  const text = '带图首发'
  const a = await view('?oa:chat')
  const path = root + '/图.png'
  writeFileSync(path, png)
  await a.page.locator('input[type=file][accept]').setInputFiles(path)
  await a.page.locator('.attachment-item.ready').waitFor()
  await a.input.fill(text)
  const b = await view()
  const both = [a, b]
  const send = (item: typeof a) => item.page.getByRole('button', { name: '发送', exact: true })
  const ready = async (item: typeof a) => {
    await item.page.getByRole('button', { name: '移除 图.png' }).waitFor()
    await t.waitFor(async () => {
      assert.equal(await item.input.inputValue(), text)
      assert.ok(await send(item).isEnabled())
    }, { timeout: 10000 })
  }
  await Promise.all(both.map(ready))
  a.gate.delayCreate = true
  await send(a).click()
  await t.waitFor(() => assert.equal(a.gate.delayed.length, 1))
  const original = a.gate.delayed[0]!
  const key = original[0].idempotencyKey
  assert.ok(key)
  await t.waitFor(() => {
    assert.deepEqual(b.gate.absent, [key])
    assert.deepEqual(messages(), [{ text, step: 'failed' }])
  }, { timeout: 10000 })
  const reader = await browser(t)(address())
  t.after(reader.close)
  const { backend } = reader
  assert.deepEqual((await backend[methods.history]()).entries, [])
  assert.deepEqual(received(text), [])
  a.gate.delayCreate = false
  await Promise.all(both.map(async item => {
    item.page.on('dialog', dialog => dialog.accept())
    await item.page.reload()
    await item.failure.filter({ hasText: '第一句没送到。' }).waitFor()
    assert.equal(await item.input.inputValue(), '')
    await t.waitFor(async () => assert.ok(await item.retry.isEnabled()), { timeout: 10000 })
    item.gate.hold = methods.create
  }))
  await Promise.all(both.map(item => item.retry.evaluate(button => (button as HTMLButtonElement).click())))
  await t.waitFor(() => {
    for (const { gate } of both) assert.equal(gate.replies.length, 1)
  }, { timeout: 15000 })
  // The old document is gone. Deliver its original arguments over another authenticated connection.
  const late = await backend[methods.create](...original)
  for (const { gate } of both) gate.replies[0]!.deliver()
  for (const { page } of both) {
    await page.getByText('已收到图', { exact: true }).waitFor()
    await page.locator('.sent-picture canvas').waitFor()
  }
  const agents = await backend[methods.history]()
  const history = await backend[methods.fetch](late.id, { direction: 'tail', limit: 40, projection: 'projected', wholeTurns: true })
  assert.deepEqual(agents.entries.map(item => item.agent.id), [late.id])
  assert.equal(history.entries.filter(entry => entry.item.type === 'user_message').length, 1)
  assert.equal(received(text).length, 1)
  assert.deepEqual(both.map(item => item.gate.replies[0]!.value.id), [late.id, late.id])
  const creates = both.flatMap(item => item.gate.calls).filter(call => call.id === methods.create || call.id === methods.createWorkspace)
  assert.deepEqual(creates.map(call => call.input[0]?.idempotencyKey), [key, key, key])
  await t.waitFor(() => assert.deepEqual(messages(), []))
})

for (const kind of ['已有目录', '新目录']) {
  test('首句创建时对话服务被杀，两个窗口留在对话里说同一句，放回后只发一次就能送到 · ' + kind, { timeout: 45000 }, async t => {
    const text = '带图首发'
    const { root, home, page, send, view, received, creates, messages } = await firstPicture(t, text)
    if (kind === '新目录') {
      mkdirSync(home + '/fresh')
      await page.locator('.composer.draft .location').click()
      await page.getByPlaceholder('搜索目录').fill('fresh')
      await page.getByRole('button', { name: 'fresh', exact: true }).click()
    }
    const other = await view('', true)
    await t.waitFor(async () => assert.equal(await other.input.inputValue(), text), { timeout: 10000 })
    const failure = page.locator('.outgoing .assistant')
    const reasons: string[] = []
    page.on('console', message => {
      if (message.text().startsWith('保存提示 ')) reasons.push(message.text())
    })
    await page.locator('.transcript').evaluate(node => {
      new MutationObserver(() => console.log('保存提示 ' + node.textContent)).observe(node, { childList: true, subtree: true })
    })
    writeFileSync(home + '/hold-thread', '')
    try {
      await send.click()
      await t.waitFor(() => assert.ok(existsSync(home + '/starting')), { timeout: 15000 })
      const { pid } = JSON.parse(readFileSync(root + '/data/paseo/paseo.pid', 'utf8'))
      const worker = processes(pid).get(pid)
      assert.ok(worker && worker.parent === process.pid)
      assert.ok(signal(worker, 'SIGKILL'))
    } finally { rmSync(home + '/hold-thread', { force: true }) }
    const shown = async (item: Page) => {
      await item.locator('.outgoing .assistant').getByText('对话服务已断开，没确认送到', { exact: true }).waitFor()
      assert.equal(await item.locator('.userRow .bubble').textContent(), text)
      assert.equal(await item.locator('.userRow .sent-files').textContent(), '图.png')
      assert.equal(await item.locator('.hello').isVisible(), false)
      assert.equal(await item.locator('textarea.input').inputValue(), '')
      assert.equal(await item.getByRole('button', { name: '重试第一句' }).count(), 0)
    }
    await Promise.all([page, other.page].map(shown))
    await other.page.reload()
    await shown(other.page)
    assert.equal(await failure.count(), 1)
    assert.equal(creates.length, 1)
    assert.equal(creates[0]?.id, kind === '新目录' ? methods.createWorkspace : methods.create)
    assert.deepEqual(received(text), [])
    await page.getByRole('button', { name: '放回输入框' }).click()
    await page.locator('.hello').waitFor()
    assert.equal(await page.locator('textarea.input').inputValue(), text)
    await page.getByRole('button', { name: '移除 图.png' }).waitFor()
    await send.click()
    await page.getByText('已收到图', { exact: true }).waitFor()
    await page.locator('.sent-picture canvas').waitFor()
    assert.equal(await page.locator('.userRow').count(), 1)
    await t.waitFor(() => assert.deepEqual(messages(), []))
    assert.notEqual(creates[0]?.input[0]?.idempotencyKey, creates[1]?.input[0]?.idempotencyKey)
    assert.equal(received(text).length, 1)
    await other.page.getByText('已收到图', { exact: true }).waitFor()
    assert.equal(await other.page.locator('.userRow').count(), 1)
    assert.equal(creates.length, 2)
    assert.doesNotMatch(reasons.join('\n'), /Daemon client closed|DAEMON_CONNECTION_LOST|agent_request_outcome_unknown/)
  })
}
