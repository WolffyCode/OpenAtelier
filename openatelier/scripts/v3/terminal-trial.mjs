/** Run from the repository root after building, with node --test openatelier/scripts/v3/terminal-trial.mjs. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { alive, identity, processes } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { test } from 'node:test'
import { application, closeTab, copyAll, enter, focus, openTerminal, quit, rows, see, shell, until } from './terminal-pages.mjs'

const calling = '[data-tab] [aria-label="要你看"] .statusDot'

async function noNotifications(page) {
  const bell = page.locator('[data-id="oa:app.notifications"]')
  await bell.click()
  await page.getByText('没有通知', { exact: true }).waitFor()
  assert.equal(await bell.locator('.oa-bell-badge').count(), 0)
  assert.equal(await page.locator('[data-oa-notice-center] button').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.noticeCalls), [])
  await page.keyboard.press('Escape')
}

test('两个窗口轮流输入，清屏保留同一行和光标，两边的历史一起清空', async t => {
  const app = application(t)
  const a = await app.visit()
  const first = await openTerminal(a)
  await enter(first, 'print "first:$$:"; repeat 60 print earlier')
  await see(first, 'earlier')
  const b = await app.visit()
  const second = b.locator('[data-oa-card]')
  await see(second, 'earlier')
  for (const [card, word] of [[first, 'one'], [second, 'two'], [first, 'three'], [second, 'four']]) {
    await enter(card, 'print "' + word + ':$$:"')
    for (const target of [first, second]) await see(target, new RegExp(word + ':\\d+:'))
  }
  const lines = await copyAll(first)
  const pid = lines.find(line => /^first:\d+:$/.test(line)).split(':')[1]
  assert.deepEqual(lines.filter(line => /:\d+:$/.test(line)), ['first', 'one', 'two', 'three', 'four'].map(word => word + ':' + pid + ':'))
  assert.deepEqual(await copyAll(second), lines)
  await focus(second)
  await b.keyboard.type('print left')
  await see(first, 'READY> print left')
  await b.keyboard.press('Meta+KeyK')
  for (const card of [first, second]) {
    await rows(card).locator(':scope > div').first().filter({ hasText: 'READY> print left' }).waitFor()
    const text = await copyAll(card)
    assert.equal(text.length, await rows(card).locator(':scope > div').count())
    assert.equal(text[0], 'READY> print left')
    assert.ok(text.slice(1).every(line => line === ''))
  }
  await enter(first, 'right')
  for (const card of [first, second]) await see(card, 'READY> print leftrightleftrightREADY>')
})

test('一个窗口在看时响铃不亮，都离开才亮，点回同步清除且不发通知', async t => {
  const app = application(t)
  const a = await app.visit()
  const first = await openTerminal(a)
  await enter(first, "printf '\\a%s\\n' $((20+22))")
  await see(first, '42')
  const b = await app.visit()
  const second = b.locator('[data-oa-card]')
  await see(second, '42')
  await enter(first, "printf '\\a%s\\n' $((40+3))")
  for (const card of [first, second]) {
    await see(card, '43')
    assert.equal(await card.locator(calling).count(), 0)
  }
  await enter(first, "printf '\\e]2;Review\\a'; mkfifo gate; read <gate; printf '\\a'; read")
  for (const card of [first, second]) await card.locator('[data-tab]').filter({ hasText: /^Review$/ }).waitFor()
  await a.mouse.click(1200, 750)
  for (let i = 0; i < 12 && (await first.boundingBox()).x + (await first.boundingBox()).width > 0; i++) {
    const x = (await first.boundingBox()).x
    await a.keyboard.press('Shift+Meta+ArrowRight')
    await until('平移画布', async () => (await first.boundingBox()).x < x - 110)
  }
  const box = await first.boundingBox()
  assert.ok(box.x + box.width <= 0)
  const sender = await openTerminal(b)
  await enter(sender, 'print go >gate')
  const edge = a.locator('.edge-dot[data-level="action"][title="Review"]')
  await edge.waitFor()
  for (const page of [a, b]) {
    const dot = page.locator(calling)
    await dot.waitFor()
    assert.equal(await dot.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(209, 154, 102)')
    await noNotifications(page)
  }
  await edge.click()
  await focus(first)
  for (const page of [a, b]) {
    await page.locator(calling).waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => window.noticeCalls), [])
  }
  assert.equal(await edge.count(), 0)
})

test('网页 cat 50 MiB，整段校验，末屏和一万行历史逐行一致', async t => {
  const app = application(t)
  const page = await app.visit()
  const card = await openTerminal(page)
  const log = Buffer.alloc(50 * 1024 * 1024)
  const count = log.length / 64
  const line = i => String(i).padStart(6, '0') + 'a'.repeat(56)
  for (let i = 0; i < count; i++) log.write(line(i) + '\r\n', i * 64)
  writeFileSync(app.home + '/lines', log)
  const expected = createHash('sha256').update(log).digest('hex')
  const received = createHash('sha256')
  const session = await page.context().newCDPSession(page)
  await session.send('Network.enable')
  let markers = 0
  let bytes = 0
  let screens = 0
  let disconnected = false
  session.on('Network.webSocketClosed', () => { disconnected = true })
  session.on('Network.webSocketFrameReceived', ({ response }) => {
    const { item } = JSON.parse(response.payloadData)
    if (item?.type === 'screen') screens++
    if (item?.type !== 'output') return
    const parts = item.text.split('\x1e')
    for (const [i, part] of parts.entries()) {
      if (i) markers++
      if (markers === 1) {
        received.update(part)
        bytes += Buffer.byteLength(part)
      }
    }
  })
  await enter(card, "stty -onlcr; printf '\\036'; cat lines; printf '\\036'; stty onlcr")
  await rows(card).filter({ hasText: line(count - 1) }).waitFor({ timeout: 90_000 })
  await rows(card).locator(':scope > div').last().filter({ hasText: 'READY>' }).waitFor()
  assert.equal(disconnected, false)
  assert.equal(screens, 0)
  assert.equal(markers, 2)
  assert.equal(bytes, log.length)
  assert.equal(received.digest('hex'), expected)
  const visible = await rows(card).locator(':scope > div').count()
  const lines = await copyAll(card)
  assert.equal(lines.length, 10000 + visible)
  assert.equal(lines.at(-1), 'READY> ')
  for (let i = 1; i < lines.length; i++) assert.equal(lines.at(-1 - i), line(count - i))
})

const font = card => rows(card).evaluate(node => getComputedStyle(node).fontSize)

async function program(card, marker) {
  await enter(card, 'zsh ~/listen')
  await see(card, /running:\d+:/)
  const pid = Number((await rows(card).textContent()).match(/running:(\d+):/)[1])
  await enter(card, marker)
  await see(card, marker + ':' + pid + ':')
  return identity(pid)
}

test('两卡运行时刷新、退出整个浏览器再打开，历史相同且原程序都能继续', async t => {
  const app = application(t)
  writeFileSync(app.home + '/listen', `print "head:$$:"
repeat 80 print line
print "running:$$:"
while read -r line; do print "$line:$$:"; done
`)
  let page = await app.visit()
  const programs = []
  for (const marker of ['alpha', 'beta']) {
    const card = await openTerminal(page)
    await enter(card, 'cd project')
    const owner = await shell(card, marker, app.home + '/project')
    const child = await program(card, marker)
    programs.push({ id: await card.getAttribute('data-oa-card'), owner, child })
  }
  const locate = id => page.locator('[data-oa-card="' + id + '"]')
  const guard = app.guard
  for (const action of ['reload', 'restart']) {
    const histories = []
    for (const { id, child } of programs) {
      const lines = await copyAll(locate(id))
      assert.ok(lines.includes('head:' + child.pid + ':'))
      histories.push(lines)
    }
    if (action === 'reload') {
      const saved = await app.visit()
      assert.equal(await saved.locator('[data-oa-card]').count(), programs.length)
      await saved.close()
      await page.reload()
      await page.getByRole('button', { name: '设置' }).first().waitFor()
    } else {
      const browser = page.context().browser()
      await browser.close()
      assert.ok(!browser.isConnected())
      page = await app.visit()
      assert.deepEqual(app.guard, guard)
    }
    assert.equal(await page.locator('[data-oa-card]').count(), programs.length)
    for (const [i, { id, owner, child }] of programs.entries()) {
      const card = locate(id)
      await see(card, 'running:' + child.pid + ':')
      assert.deepEqual(await copyAll(card), histories[i])
      await enter(card, action)
      await see(card, action + ':' + child.pid + ':')
      assert.ok(alive(owner) && alive(child))
    }
  }
})

test('字号只改当前卡，撤销期间从设置退出，重开后原目录、空提示符和各自字号都在', async t => {
  const app = application(t)
  const page = await app.visit()
  const first = await openTerminal(page)
  await enter(first, 'cd project')
  const owner = await shell(first, 'original', app.home + '/project')
  const second = await openTerminal(page)
  const other = await shell(second, 'other', app.home)
  await enter(first, "zsh -fc 'while read word; do print size:$(stty size):; done'")
  const sizes = []
  for (const [key, size] of [['Equal', 13], ['Equal', 14], ['Minus', 13], ['Digit0', 12], ['Equal', 13]]) {
    await focus(first)
    await page.keyboard.press('Meta+' + key)
    await until('字号 ' + size, async () => await font(first) === size + 'px')
    assert.equal(await font(second), '12px')
    await enter(first, 'measure')
    await until('程序报告新尺寸', async () => (await rows(first).textContent()).match(/size:\d+ \d+:/g)?.length === sizes.length + 1)
    sizes.push((await rows(first).textContent()).match(/size:(\d+) (\d+):/g).at(-1))
  }
  assert.equal(new Set(sizes).size, 3)
  assert.equal(sizes[0], sizes[2])
  assert.equal(sizes[0], sizes[4])
  await page.keyboard.press('Control+c')
  await shell(first, 'again', app.home + '/project')
  await enter(first, 'sleep 300')
  await first.locator('[data-tab]').filter({ hasText: 'sleep 300' }).waitFor()
  await focus(second)
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await page.getByText('终端', { exact: true }).last().click()
  await see(second, 'READY>')
  const pending = await shell(second, 'pending', app.home)
  const ids = await Promise.all([first, second].map(card => card.getAttribute('data-oa-card')))
  const started = performance.now()
  await closeTab(second)
  await see(second, 'other:' + other.pid + ':')
  const members = [app.guard]
  const table = processes()
  for (const member of members) members.push(...[...table.values()].filter(row => row.parent === member.pid))
  assert.ok(members.some(row => row.parent === owner.pid && row.program === 'sleep'))
  assert.ok(alive(pending))
  await quit(page, app, ['sleep 300 · project', '~'])
  assert.ok(performance.now() - started < 8000)
  const after = processes()
  for (const process of [...members, owner, other, pending]) assert.ok(!alive(process, after))
  const reopened = await app.visit()
  assert.equal(await reopened.locator('[data-tab]').count(), 2)
  for (const [id, original, cwd, size] of [[ids[0], owner, app.home + '/project', 13], [ids[1], other, app.home, 12]]) {
    const card = reopened.locator('[data-oa-card="' + id + '"]')
    await see(card, 'READY>')
    assert.equal((await rows(card).textContent()).trim(), 'READY>')
    assert.equal(await font(card), size + 'px')
    assert.notEqual((await shell(card, 'renewed', cwd)).pid, original.pid)
  }
})

test('开卡到中文换行、搜索、140% 选字、粘贴和打开网址', async t => {
  const app = application(t)
  const page = await app.visit()
  await page.keyboard.press('Shift+Meta+KeyD')
  const tile = page.getByText('终端', { exact: true }).last()
  await tile.waitFor()
  const start = performance.now()
  await tile.click()
  const card = page.locator('[data-oa-card]')
  await see(card, 'READY>')
  assert.ok(performance.now() - start <= 1000)
  const grid = rows(card)
  const style = await grid.evaluate(node => {
    const text = getComputedStyle(node)
    const surface = getComputedStyle(node.closest('.oa-terminal-screen'))
    const row = node.firstElementChild
    const range = document.createRange()
    range.selectNodeContents(row)
    return [text.fontFamily.split(',')[0], text.fontSize, text.color, surface.backgroundColor,
      row.getBoundingClientRect().height, Math.round(range.getBoundingClientRect().width / row.textContent.length),
      surface.padding]
  })
  assert.deepEqual(style, ['Monaco', '12px', 'rgb(131, 148, 150)', 'rgb(0, 43, 54)', 17, 7, '2px 5px'])
  await enter(card, 'cd project')
  await card.locator('[data-tab]').filter({ hasText: /^project$/ }).waitFor()
  // Raw mode keeps LF (Shift-Enter) distinct from CR (send).
  writeFileSync(app.home + '/ask', `stty raw -echo
print -rn -- 'question>'
reply=''
while read -rk1 ch; do
  [[ "$ch" == $'\\r' ]] && break
  [[ "$ch" == $'\\n' ]] && ch='|'
  reply+=$ch
done
stty sane
print
print -r -- "answer:$reply:"
`)
  await enter(card, 'zsh ~/ask')
  await see(card, 'question>')
  await page.keyboard.insertText('你好')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('请回答')
  await page.keyboard.press('Enter')
  await see(card, 'answer:你好|请回答:')
  await page.keyboard.press('Meta+KeyK')
  await grid.locator(':scope > div').first().filter({ hasText: 'READY>' }).waitFor()
  writeFileSync(app.home + '/sample', 'alpha needle\ncopyMe\nbeta needle\nhttps://example.test/read\n')
  await enter(card, 'cat ~/sample')
  await see(card, 'beta needle')
  await page.keyboard.press('Meta+KeyF')
  await page.getByLabel('搜索终端').fill('needle')
  for (const [key, index] of [['', 1], ['Enter', 2], ['Shift+Enter', 1]]) {
    if (key) await page.keyboard.press(key)
    await card.getByText('第 ' + index + ' 处，共 2 处').waitFor()
  }
  await page.keyboard.press('Escape')
  await page.locator('[data-id="oa:canvas.zoom"]').click()
  await page.locator('input.oa-zoom-value').fill('140')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await until('140% 重画完成', async () => await font(card) === '16.8px')
  const line = grid.locator(':scope > div').filter({ hasText: /^copyMe$/ })
  const box = await line.boundingBox()
  assert.ok(Math.abs(box.height - 17 * 1.4) < 0.5)
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 6 * 7 * 1.4 - 1, y, { steps: 8 })
  await page.mouse.up()
  await until('选中复制', async () => await page.evaluate(() => navigator.clipboard.readText()) === 'copyMe')
  await page.keyboard.type('print result-')
  await page.keyboard.press('Meta+KeyV')
  await page.keyboard.press('Enter')
  await see(card, 'result-copyMeresult-copyMe')
  const url = 'https://example.test/read'
  await page.context().route(url, route => route.fulfill({ contentType: 'text/html', body: '<title>Opened</title>' }))
  const link = grid.locator(':scope > div').filter({ hasText: url })
  const point = await link.boundingBox()
  await page.mouse.move(point.x + 38, point.y + 8)
  await page.locator('.xterm-cursor-pointer').waitFor()
  const opened = page.context().waitForEvent('page', { timeout: 5000 })
  await page.keyboard.down('Meta')
  await page.mouse.click(point.x + 38, point.y + 8)
  await page.keyboard.up('Meta')
  const tab = await opened
  await tab.waitForURL(url)
  assert.equal(await tab.title(), 'Opened')
})
