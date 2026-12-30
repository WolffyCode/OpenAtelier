/** Run separately with node --test after the build. These trials wait for real deadlines. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { alive, guardClient, identity, signal } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { application, closeTab, copyAll, enter, openTerminal, rows, see, shell, until } from './terminal-pages.mjs'

async function history(card, prefix) {
  const visible = await rows(card).locator(':scope > div').count()
  const lines = await copyAll(card)
  assert.equal(lines.length, 10000 + visible)
  assert.equal(lines.at(-1), 'READY> ')
  for (let i = 1; i < lines.length; i++) {
    assert.equal(lines.at(-1 - i), prefix + (80001 - i), '从末尾倒数第 ' + i + ' 行')
  }
}

// A visible headless tab can ignore Page.setWebLifecycleState. Stop only the renderer
// which emitted this page's mark and verify that the other window uses a different PID.
async function renderer(slow, fast) {
  const browser = await slow.context().browser().newBrowserCDPSession()
  const marks = new Map()
  browser.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) if (event.cat === 'blink.user_timing') marks.set(event.name, event.pid)
  })
  await browser.send('Tracing.start', { categories: 'blink.user_timing' })
  await slow.evaluate(() => performance.mark('slow-window'))
  await fast.evaluate(() => performance.mark('fast-window'))
  const done = once(browser, 'Tracing.tracingComplete')
  await browser.send('Tracing.end')
  await done
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo')
  await browser.detach()
  const pid = marks.get('slow-window')
  assert.ok(processInfo.some(p => p.type === 'renderer' && p.id === pid))
  assert.ok(marks.has('fast-window') && marks.get('fast-window') !== pid)
  return identity(pid)
}

test('两个窗口共用一个终端，页面卡住五秒、标签页冻结一分钟各补一屏和一万行', async t => {
  const app = application(t)
  const slow = await app.visit()
  const card = await openTerminal(slow)
  await enter(card, 'print "shared:$$:"')
  await see(card, /shared:\d+:/)
  const pid = (await rows(card).textContent()).match(/shared:(\d+):/)[1]
  const fast = await app.visit()
  const other = fast.locator('[data-oa-card]')
  await see(other, 'shared:' + pid + ':')
  const session = await slow.context().newCDPSession(slow)
  await session.send('Network.enable')
  let screens = 0
  session.on('Network.webSocketFrameReceived', ({ response }) => {
    if (JSON.parse(response.payloadData).item?.type === 'screen') screens++
  })
  await session.send('Debugger.enable')
  const target = await renderer(slow, fast)
  for (const frozen of [false, true]) {
    const prefix = frozen ? 'frozen-' : 'blocked-'
    const before = screens
    if (frozen) {
      await session.send('Debugger.disable')
      assert.ok(signal(target, 'SIGSTOP'))
    } else {
      const paused = new Promise(resolve => session.once('Debugger.paused', resolve))
      await session.send('Debugger.pause')
      await paused
    }
    const start = performance.now()
    try {
      await enter(other, 'for i in {1..80000}; do print ' + prefix + '$i; done')
      await see(other, prefix + '80000')
      await delay(Math.max(0, (frozen ? 60_000 : 5000) - (performance.now() - start)))
      if (frozen) assert.match(execFileSync('/bin/ps', ['-p', String(target.pid), '-o', 'stat='], { encoding: 'utf8' }), /T/)
    } finally {
      if (frozen) assert.ok(signal(target, 'SIGCONT'))
      else await session.send('Debugger.resume')
    }
    await see(card, prefix + '80000')
    await history(card, prefix)
    await history(other, prefix)
    await enter(card, 'print "' + prefix + 'back:$$:"')
    await see(other, prefix + 'back:' + pid + ':')
    assert.equal(screens - before, 1, prefix)
  }
})

test('运行中关闭、点撤销继续输入，再关十秒后重开，新终端留在原目录，exit 不留撤销', async t => {
  const app = application(t)
  const page = await app.visit()
  const card = await openTerminal(page)
  await enter(card, 'cd project')
  const owner = await shell(card, 'owner', app.home + '/project')
  await enter(card, `zsh -fc 'while read line; do print "$line:$$:"; done'`)
  await enter(card, 'before')
  await see(card, /before:\d+:/)
  const child = identity(Number((await rows(card).textContent()).match(/before:(\d+):/)[1]))
  assert.notEqual(child.pid, owner.pid)
  await closeTab(card)
  await card.waitFor({ state: 'detached' })
  const observer = await app.visit()
  assert.equal(await observer.locator('[data-oa-card]').count(), 0)
  await observer.close()
  await page.getByText('撤销', { exact: true }).click()
  await see(card, 'before:' + child.pid + ':')
  await enter(card, 'after')
  await see(card, 'after:' + child.pid + ':')
  await closeTab(card)
  await card.waitFor({ state: 'detached' })
  assert.ok(alive(owner) && alive(child))
  await delay(10_000)
  assert.ok(!alive(owner) && !alive(child))
  await page.keyboard.press('Shift+Meta+KeyR')
  await see(card, 'READY>')
  assert.equal((await rows(card).textContent()).trim(), 'READY>')
  const fresh = await shell(card, 'fresh', app.home + '/project')
  assert.notEqual(fresh.pid, owner.pid)
  await enter(card, 'exit')
  await card.waitFor({ state: 'detached' })
  assert.equal(await page.getByText('撤销', { exact: true }).count(), 0)
  assert.ok(!alive(fresh))
})

test('复制页签，关掉副本并删除另一张未显示的画布，只留下原终端', async t => {
  const app = application(t)
  const page = await app.visit()
  const card = await openTerminal(page)
  await enter(card, 'cd project')
  const directory = app.home + '/project'
  const owner = await shell(card, 'original', directory)
  await card.locator('[data-tab]').click({ button: 'right' })
  await page.getByText('复制页签', { exact: true }).click()
  await see(card, 'READY>')
  assert.equal(await card.locator('[data-tab]').count(), 2)
  const copy = await shell(card, 'copy', directory)
  assert.notEqual(copy.pid, owner.pid)
  await page.keyboard.press('Shift+Meta+KeyE')
  await card.waitFor({ state: 'detached' })
  const hidden = await openTerminal(page)
  const extra = await shell(hidden, 'extra', app.home)
  await page.keyboard.press('Shift+Meta+KeyJ')
  await page.locator('.oa-cv-row').filter({ hasText: '默认' }).click()
  await see(card, 'copy:' + copy.pid + ':')
  await hidden.waitFor({ state: 'detached' })
  await closeTab(card)
  await see(card, 'original:' + owner.pid + ':')
  await page.keyboard.press('Shift+Meta+KeyJ')
  await page.locator('.oa-cv-row:not([data-shown])').click({ button: 'right' })
  await page.getByText('删除画布…', { exact: true }).click()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  assert.ok(alive(extra) && alive(copy))
  await delay(10_000)
  assert.ok(!alive(extra) && !alive(copy))
  await page.reload()
  await see(card, 'original:' + owner.pid + ':')
  assert.deepEqual(await shell(card, 'remaining', directory), owner)
  assert.equal(await card.locator('[data-tab]').count(), 1)
  await page.keyboard.press('Shift+Meta+KeyJ')
  assert.equal(await page.locator('.oa-cv-row').count(), 1)
})

test('读不到画布时跨过撤销期限，恢复后两个页签都能在原进程继续输入', async t => {
  const app = application(t)
  const page = await app.visit()
  const card = await openTerminal(page)
  const original = await shell(card, 'original', app.home)
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await page.getByText('终端', { exact: true }).last().click()
  await see(card, 'READY>')
  const extra = await shell(card, 'extra', app.home)
  assert.notEqual(original.pid, extra.pid)
  const view = app.dataRoot + '/layout/last-view.json'
  const cardId = await card.getAttribute('data-oa-card')
  const tabId = await card.locator('.shownCardTab').getAttribute('data-tab')
  await until('第二个页签已记入窗口视图', () => existsSync(view)
    && JSON.parse(readFileSync(view, 'utf8')).cards[cardId]?.selected === tabId)
  const observer = await app.visit()
  await see(observer.locator('[data-oa-card]'), 'extra:' + extra.pid + ':')
  await observer.close()
  // Damage only this instance's shared document, leaving the window selection intact.
  const canvas = app.dataRoot + '/layout/canvas.json'
  const saved = readFileSync(canvas)
  try {
    writeFileSync(canvas, '{broken')
    await page.reload()
    await page.getByText('画布存档 layout/canvas.json 被换过或拿走了，请放回原来的文件。改动还在，终端还在跑。', { exact: true }).waitFor()
    await delay(10_000)
    assert.ok(alive(original) && alive(extra))
    assert.equal(readFileSync(canvas, 'utf8'), '{broken')
  } finally {
    writeFileSync(canvas, saved)
  }
  await page.reload()
  await see(card, 'extra:' + extra.pid + ':')
  assert.deepEqual(await shell(card, 'second', app.home), extra)
  await card.locator('[data-tab]').first().click()
  await see(card, 'original:' + original.pid + ':')
  assert.deepEqual(await shell(card, 'first', app.home), original)
})

for (const offline of [true, false]) {
  test(offline ? '断线关卡，恢复连接后才开始倒计时' : '撤销期限内强杀后台，按原期限关闭且不误停邻居', async t => {
    const app = application(t)
    const page = await app.visit()
    const first = await openTerminal(page)
    const kept = await shell(first, 'kept', app.home)
    const second = await openTerminal(page)
    const closing = await shell(second, 'closing', app.home)
    const observer = await app.visit()
    await see(observer.locator('[data-oa-card]').filter({ hasText: 'closing:' }), 'closing:' + closing.pid + ':')
    await observer.close()
    const disconnected = page.getByText('连接已断开，正在重新连接…', { exact: true })
    if (offline) {
      // Offline mode blocks new requests but keeps existing WebSockets alive.
      await page.context().setOffline(true)
      const session = await page.context().newCDPSession(page)
      const { result } = await session.send('Runtime.evaluate', { expression: 'WebSocket.prototype' })
      const { objects } = await session.send('Runtime.queryObjects', { prototypeObjectId: result.objectId })
      await session.send('Runtime.callFunctionOn', {
        objectId: objects.objectId, functionDeclaration: 'function () { for (const socket of this) socket.close() }',
      })
      await session.detach()
      await disconnected.waitFor()
    }
    const requested = performance.now()
    await closeTab(second)
    await second.waitFor({ state: 'detached' })
    const deadline = performance.now() + 10_000
    const marker = 'kept:' + kept.pid + ':'
    let reattached = false
    page.on('websocket', socket => {
      socket.on('framereceived', ({ payload }) => {
        const { item } = JSON.parse(payload)
        if (item?.type === 'screen' && item.text.includes(marker)) reattached = true
      })
    })
    async function checkPage() {
      await Promise.all([
        disconnected.waitFor({ state: 'hidden', timeout: 20_000 }),
        until('原窗口重新收到邻居的整屏', () => reattached, 20_000),
      ])
      assert.deepEqual(await shell(first, 'connected', app.home), kept)
    }
    if (offline) {
      await delay(9000)
      assert.ok(alive(closing))
      await page.context().setOffline(false)
      await checkPage()
      assert.ok(alive(closing))
      await until('重连保存后结束已关闭的终端', () => !alive(closing))
    } else {
      const saved = await app.visit()
      const cards = saved.locator('[data-oa-card]')
      await see(cards, marker)
      assert.equal(await cards.count(), 1)
      await saved.close()
      const client = guardClient(app.guard.path)
      const backend = await client.get('backend')
      assert.ok(backend && alive(closing))
      const killed = performance.now()
      assert.ok(signal(backend, 'SIGKILL'))
      await disconnected.waitFor()
      await until('看守已拉起新后台', async () => {
        const next = await client.get('backend')
        return next && next.pid !== backend.pid && alive(next)
      })
      // Check the original undo window independently of browser recovery and input latency.
      assert.ok(alive(closing), '新后台就绪前误停了待撤销的终端')
      async function checkExpiry() {
        await until('到期只结束已关闭的终端', () => !alive(closing), deadline - performance.now())
        const ended = performance.now()
        assert.ok(ended - requested >= 8000, '没有等满撤销期限')
        assert.ok(ended <= deadline && ended - killed < 8000, '重启后重新计算了撤销期限')
      }
      await Promise.all([checkExpiry(), checkPage()])
    }
    assert.equal(await second.count(), 0)
    await page.reload()
    await see(first, 'connected:' + kept.pid + ':')
    assert.deepEqual(await shell(first, 'reloaded', app.home), kept)
    assert.equal(await page.locator('[data-oa-card]').count(), 1)
  })
}
