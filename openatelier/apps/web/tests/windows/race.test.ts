import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, waitForEmpty } from '@openatelier/backend-core-guard'
import { banner, board, cards, pair, until, type Page } from './pair.ts'
import { drag, editBoard, newCard, openBoardEditor, newTerminal, terminal, saved, seeded, seededView, sharedCard, tabs } from './actions.ts'

type Windows = Awaited<ReturnType<typeof pair>>

async function both(first: () => Promise<void>, second: () => Promise<void>) {
  const start = performance.now()
  await Promise.all([first(), second()])
  assert.ok(performance.now() - start <= 100, '两次手势提交超出 100 ms，未构成并发')
}

async function fields(page: Page) {
  return page.evaluate(({ board, cards, tabs }) => ({
    name: document.querySelector(board)?.textContent,
    cards: [...document.querySelectorAll<HTMLElement>(cards)].map(node => {
      const rect = node.getBoundingClientRect()
      const stage = document.querySelector('.stage')!.getBoundingClientRect()
      return {
        id: node.dataset.oaCard!, x: rect.x - stage.x, y: rect.y - stage.y,
        width: rect.width, height: rect.height, pinned: node.hasAttribute('data-pinned'),
        tabs: [...node.querySelectorAll<HTMLElement>(tabs)].map(tab => ({ id: tab.dataset.tab, name: tab.ariaLabel })),
      }
    }).sort((a, b) => a.id.localeCompare(b.id)),
  }), { board, cards, tabs })
}

async function compare(f: Windows) {
  await delay(550)
  const [left, right] = await Promise.all([fields(f.a), fields(f.b)])
  assert.deepEqual(left, right, '两边的画布、卡片或页签不一致')
  for (const page of [f.a, f.b]) assert.ok(await page.locator(banner).isHidden(), '一边报了保存冲突')
  const stored = saved(f.dataRoot)
  // Read back through the real application after removing both pages and the in-memory store.
  await Promise.all([f.a.close(), f.b.close()])
  const [guard] = f.guards
  assert.ok(guard)
  await guardClient(guard.path).quit()
  assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
  const reopened = await f.open(false)
  await until('重开时卡片未就绪', async () => await reopened.locator(cards).count() === left.cards.length, 3000)
  assert.deepEqual(await fields(reopened), left, '重新打开后与原窗口不一致')
  const records = JSON.parse(stored).data.records
  const diskCards = records.filter((r: { type: string }) => r.type === 'card')
  assert.equal(diskCards.length, left.cards.length)
  for (const card of left.cards) {
    const onDisk = diskCards.find((r: { id: string }) => r.id === card.id)
    assert.ok(onDisk && onDisk.closedAt === undefined)
    assert.equal(onDisk.rect.x, card.x)
    assert.equal(onDisk.rect.y, card.y)
    assert.equal(onDisk.rect.w, card.width)
    assert.equal(onDisk.rect.h, card.height)
    assert.equal(Boolean(onDisk.pinned), card.pinned)
    const order = card.tabs.map(tab => {
      const row = records.find((r: { id: string }) => r.id === tab.id)
      assert.equal(row.cardId, card.id)
      return row.order
    })
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
    assert.equal(records.filter((r: { cardId?: string }) => r.cardId === card.id).length, order.length)
    assert.equal(records.find((r: { id: string }) => r.id === onDisk.canvasId).name, left.name)
  }
  assert.ok(saved(f.dataRoot) === stored)
  return { reopened, left }
}

test('04 不同卡片同时移动', async t => {
  const f = await pair(t, { async prepare(page) {
    for (const x of [260, 790]) { await page.mouse.move(x, 160); await newCard(page) }
    await delay(500)
  } })
  const { a, b } = f
  const expected = await fields(a)
  assert.equal(expected.cards.length, 2)
  const [one, two] = expected.cards
  await drag(a, 0, 40, '[data-oa-card="' + one!.id + '"]')
  await drag(b, 0, 60, '[data-oa-card="' + two!.id + '"]')
  await both(() => a.mouse.up(), () => b.mouse.up())
  one!.y += 40
  two!.y += 60
  assert.deepEqual((await compare(f)).left, expected)
})

test('04 同卡同时挪位置和加页签', async t => {
  const f = await pair(t, { prepare: seededView })
  const { a, b } = f
  await sharedCard(a, b)
  const before = (await fields(a)).cards[0]!
  await drag(a, 40, 35)
  await both(() => a.mouse.up(), () => b.keyboard.press('Meta+Shift+Alt+KeyT'))
  const card = (await compare(f)).left.cards[0]!
  assert.equal(card.tabs.length, 2)
  assert.deepEqual(card, { ...before, x: before.x + 40, y: before.y + 35, tabs: card.tabs })
})

test('04 同一字段以后到的为准', async t => {
  // Keep the two gestures simultaneous. Release the second frame only after the first write is durable.
  const release = Promise.withResolvers<void>()
  const f = await pair(t, { prepare: seeded, async browserConnect(page) {
    await page.routeWebSocket('**/oa:wire/*', socket => {
      const server = socket.connectToServer()
      socket.onMessage(async frame => {
        if (frame.toString().includes('后到')) await release.promise
        server.send(frame)
      })
    })
  } })
  const { a, b } = f
  await Promise.all([editBoard(a, '先到'), editBoard(b, '后到')])
  try {
    await both(() => a.keyboard.press('Enter'), () => b.keyboard.press('Enter'))
    await until('第一笔未落盘', () => saved(f.dataRoot).includes('先到'))
  } finally { release.resolve() }
  assert.equal((await compare(f)).left.name, '后到')
})

for (const first of ['名字', '颜色']) {
  test('04 两边都开着改画布，一边改名字一边换颜色，两样都留下 · 先存' + first, async t => {
    const f = await pair(t, { prepare: seeded })
    const { a, b, dataRoot } = f
    await Promise.all([openBoardEditor(a), openBoardEditor(b)])
    await a.locator('.oa-name-field').fill('新名字')
    await b.locator('.oa-name-swatch[data-color=green]').click()
    const steps = [
      { page: a, value: '新名字' },
      { page: b, value: '"green"' },
    ]
    if (first === '颜色') steps.reverse()
    for (const { page, value } of steps) {
      await page.locator('.oa-name-primary').click()
      await until('没有存上' + value, () => saved(dataRoot).includes(value))
    }
    assert.equal((await compare(f)).left.name, '新名字')
    const { records } = JSON.parse(saved(dataRoot)).data
    const { name, color } = records.find((record: { type: string }) => record.type === 'canvas')
    assert.deepEqual({ name, color }, { name: '新名字', color: 'green' })
  })
}

test('04 同一终端页签同时换目录和改字号', async t => {
  const f = await pair(t, { prepare: newTerminal })
  const { a, b } = f
  await sharedCard(a, b)
  const width = (page: Page) => page.locator(terminal).evaluate(node => node.clientWidth)
  const initial = await width(b)
  await b.locator(terminal).click()
  await a.locator(terminal).click()
  await a.keyboard.type('cd /private/tmp')
  await both(() => a.keyboard.press('Enter'), () => b.keyboard.press('Meta+Equal'))
  await delay(550)
  const changed = await width(b)
  assert.notEqual(changed, initial)
  for (const page of [a, b]) {
    assert.equal(await width(page), changed, '同一行列数下的字宽不一致')
    assert.equal(await page.locator('.shownCardTab .title').innerText(), 'tmp')
  }
  const { reopened } = await compare(f)
  await reopened.locator(terminal).waitFor()
  await reopened.locator('.shownCardTab .title').filter({ hasText: /^tmp$/ }).waitFor()
  // A new shell starts at its default size until the page has measured the card.
  await until('重开后终端宽度没有回到原来的字号', async () => await width(reopened) === changed, 3000)
  const id = await reopened.locator(tabs).getAttribute('data-tab')
  const records = JSON.parse(saved(f.dataRoot)).data.records
  const tab = records.find((record: { id: string }) => record.id === id)
  assert.equal(tab.state.fontSize, 13)
  assert.equal(tab.state.cwd, '/private/tmp')
})

test('04 同时往同一卡片加页签，保留两份且次序一致', async t => {
  const f = await pair(t, { prepare: seededView })
  const { a, b } = f
  await sharedCard(a, b)
  const initial = await a.locator(tabs).getAttribute('data-tab')
  await both(() => a.keyboard.press('Meta+Shift+KeyT'), () => b.keyboard.press('Meta+Shift+Alt+KeyT'))
  const selected = await Promise.all([a, b].map(page => page.locator('.shownCardTab').getAttribute('data-tab')))
  assert.equal(new Set([initial, ...selected]).size, 3)
  const card = (await compare(f)).left.cards[0]!
  assert.deepEqual(card.tabs.map(tab => tab.id).sort(), [initial, ...selected].sort())
})
