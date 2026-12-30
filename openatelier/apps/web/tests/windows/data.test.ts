import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { board, cards, pair, until } from './pair.ts'
import { box, createBoard, draft, drag, editBoard, fixed, newCard, newChat, seeded, sharedCard, tabs, zoom } from './actions.ts'

// Local rendering and local assertions also spend part of the half second.
function follows(changed: number, reason: string, check: () => Promise<boolean>) {
  const remaining = 500 - (performance.now() - changed)
  assert.ok(remaining > 0, '本窗口已用完 500 ms')
  return until(reason, check, remaining)
}

test('01 改画布名字和颜色', async t => {
  const { a, b } = await pair(t)
  await editBoard(a, '工作台')
  await a.locator('.oa-name-swatch[data-color="blue"]').click()
  await a.locator('.oa-name-primary').click()
  const changed = performance.now()
  await a.locator(board).filter({ hasText: '工作台' }).waitFor()
  const color = (page: typeof a) => page.locator('[data-id="oa:canvas.list"]').evaluate(node =>
    getComputedStyle(node).getPropertyValue('--oa-square-color'))
  const blue = await color(a)
  assert.ok(blue)
  assert.equal(await a.locator(board).innerText(), '工作台')
  await follows(changed, '另一边的名字或颜色未更新', async () =>
    await b.locator(board).innerText() === '工作台' && await color(b) === blue)
})

test('01 挪卡松手才同步，另一边镜头不动', async t => {
  const { a, b } = await pair(t, { prepare: seeded })
  const card = await sharedCard(a, b)
  const before = await box(b)
  const source = await box(a)
  await drag(a, -80, 30, card)
  await delay(520)
  assert.deepEqual(await box(b), before)
  await a.mouse.up()
  const changed = performance.now()
  assert.deepEqual(await box(a), { ...source, x: source.x - 80, y: source.y + 30 })
  await follows(changed, '另一边未跟着移动相同距离', async () => {
    const next = await box(b)
    return next.x === before.x - 80 && next.y === before.y + 30 && next.width === before.width
  })
})

test('01 开卡不抢焦点', async t => {
  const { a, b } = await pair(t, { prepare: seeded })
  const first = await sharedCard(a, b)
  await b.locator(first + ' [data-oa-head-blank]').click()
  const before = await box(b)
  await newCard(a)
  const changed = performance.now()
  const next = await a.locator(cards + '[data-focused]').getAttribute('data-oa-card')
  assert.ok(next && !first.includes(next))
  await follows(changed, '另一边未出现新卡', () => b.locator('[data-oa-card="' + next + '"]').isVisible())
  assert.equal(await b.locator(cards).count(), 2)
  assert.ok(await b.locator(first + '[data-focused]').isVisible())
  assert.deepEqual(await box(b, first), before)
})

for (const close of [false, true]) {
  test(close ? '01 关掉对方露着的页签后选相邻页签' : '01 开页签不改变对方露着的页签', async t => {
    const { a, b } = await pair(t, { async prepare(page) {
      await seeded(page)
      if (close) {
        await page.keyboard.press('Meta+Shift+KeyT')
        await delay(300)
      }
    } })
    await sharedCard(a, b)
    const visible = await b.locator('.shownCardTab').getAttribute('data-tab')
    assert.ok(visible)
    if (close) await a.locator('[data-tab="' + visible + '"]').click()
    await a.keyboard.press(close ? 'Meta+Shift+KeyW' : 'Meta+Shift+KeyT')
    const changed = performance.now()
    const ids = await a.locator(tabs).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-tab')))
    assert.equal(ids.length, close ? 1 : 2)
    await follows(changed, '另一边页签数量未更新', async () => await b.locator(tabs).count() === ids.length)
    assert.deepEqual(await b.locator(tabs).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-tab'))), ids)
    assert.equal(await b.locator('.shownCardTab').getAttribute('data-tab'), close ? ids[0] : visible)
  })
}

test('01 去掉边栏按钮', async t => {
  const { a, b } = await pair(t)
  assert.ok(await b.locator(zoom).isVisible())
  await a.locator(zoom).click({ button: 'right' })
  await a.getByText('从栏里拿掉').click()
  const changed = performance.now()
  assert.ok(await a.locator(zoom).isHidden())
  await follows(changed, '另一边仍显示缩放按钮', () => b.locator(zoom).isHidden())
})

test('01 切换到固定一屏', async t => {
  const { a, b } = await pair(t)
  const changed = await fixed(a)
  await follows(changed, '另一边仍允许无限缩放', () => b.locator(zoom + '[data-locked]').isVisible())
})

test('01 删除正在看的画布，退到前一张', async t => {
  const { a, b } = await pair(t, { async prepare(page) { await createBoard(page); await delay(1300) } })
  assert.equal(await b.locator(board).innerText(), '画布乙')
  await a.keyboard.press('Meta+Alt+Shift+Backspace')
  await a.getByRole('button', { name: '删除', exact: true }).click()
  const changed = performance.now()
  assert.equal(await a.locator(board).innerText(), '画布 1')
  await follows(changed, '另一边仍停留在已删除画布', async () => await b.locator(board).innerText() === '画布 1')
  await b.locator(board).click()
  assert.deepEqual(await b.locator('.oa-cv-rowTitle').allTextContents(), ['画布 1'])
})

test('01 撤销关卡保留原编号', async t => {
  let original: string | null = null
  const { a, b } = await pair(t, { async prepare(page) {
    await seeded(page)
    original = await page.locator(cards).getAttribute('data-oa-card')
    await page.locator('[data-oa-head-blank]').hover()
    await page.getByLabel('关闭卡片').click()
    await delay(300)
  } })
  assert.equal(await b.locator(cards).count(), 0)
  await a.keyboard.press('Meta+Shift+KeyR')
  const changed = performance.now()
  const id = await a.locator(cards).getAttribute('data-oa-card')
  assert.ok(id && id === original)
  await follows(changed, '另一边未恢复卡片', () => b.locator('[data-oa-card="' + id + '"]').isVisible())
})

test('01 浏览器打草稿，客户端跟着显示', async t => {
  const { a, b } = await pair(t, { async prepare(page) { await newChat(page); await delay(350) } })
  await sharedCard(a, b)
  await draft(b).fill('草稿甲')
  const changed = performance.now()
  assert.equal(await draft(b).inputValue(), '草稿甲')
  await follows(changed, '客户端草稿没变', async () => await draft(a).inputValue() === '草稿甲')
})
