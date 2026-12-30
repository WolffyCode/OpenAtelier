import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { board, cards, pair, until, type Page } from './pair.ts'
import { box, draft, drag, editBoard, newChat, readyToType, saved, seeded, sharedCard } from './actions.ts'

async function twenty(b: Page, root: string, check: (name: string) => Promise<void>) {
  const missing: string[] = []
  for (let i = 1; i <= 20; i++) {
    const name = '改名' + i
    await editBoard(b, name)
    const before = saved(root)
    await b.keyboard.press('Enter')
    await b.locator(board).filter({ hasText: name }).waitFor()
    try {
      await Promise.all([
        until(name + '没有落盘', () => saved(root) !== before),
        check(name),
      ])
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error
      missing.push(error.message)
    }
  }
  assert.deepEqual(missing, [])
}

test('06 拖着卡片接收二十次改名，松手后对方看到最终位置', async t => {
  const { a, b, dataRoot } = await pair(t, { prepare: seeded })
  await sharedCard(a, b)
  const start = await box(b)
  await drag(a, 50, 40)
  const held = await box(a)
  await twenty(b, dataRoot, async name => {
    await until('拖动时未收到' + name, async () => {
      assert.deepEqual(await box(a), held)
      return await a.locator(board).innerText() === name
    })
  })
  await a.mouse.up()
  await until('松手后未移到目标位置', async () => {
    const next = await box(b)
    return next.x === start.x + 50 && next.y === start.y + 40
  })
})

test('06 拖动时另一端关卡，松手不复活，撤销只恢复一次', async t => {
  const { a, b } = await pair(t, { prepare: seeded })
  const card = await sharedCard(a, b)
  const original = await box(a)
  await drag(a, 50, 40)
  await b.locator('[data-oa-head-blank]').hover()
  await b.getByLabel('关闭卡片').click()
  await b.locator(card).waitFor({ state: 'detached' })
  await until('拖着的卡未被取消', () => a.locator(card).isHidden())
  await a.mouse.up()
  await delay(500)
  for (const page of [a, b]) assert.equal(await page.locator(cards).count(), 0)
  await a.keyboard.press('Meta+Shift+KeyR')
  await until('撤销关卡后没有恢复', () => b.locator(card).isVisible())
  assert.deepEqual(await box(a), original)
  assert.equal(await b.locator(cards).count(), 1)
})

test('06 中文组词时收到二十次改名，输入框、焦点和候选字不变', async t => {
  const { a, b, dataRoot } = await pair(t, { async prepare(page) { await newChat(page); await delay(500) } })
  await sharedCard(a, b)
  const input = draft(a)
  await input.click()
  const original = await input.elementHandle()
  const cdp = await a.context().newCDPSession(a)
  await cdp.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
  await twenty(b, dataRoot, async name => {
    await until('组词时未收到' + name, async () => {
      assert.ok(await original.evaluate(node => node.matches(':focus')))
      assert.equal(await input.inputValue(), 'nihao')
      assert.notEqual(await draft(b).inputValue(), 'nihao')
      return await a.locator(board).innerText() === name
    })
  })
  await cdp.send('Input.insertText', { text: '你好' })
  assert.equal(await input.inputValue(), '你好')
  await until('上屏后对方草稿未更新', async () => await draft(b).inputValue() === '你好')
})

for (const [label, original, start] of [
  ['原来是空的', '', 0], ['接在字后面', '起始', 2], ['全选以后', '起始', 0], ['选中一部分以后', '起始', 1],
] as const) {
  test('06 取消中文组词什么都不写，接回对方刚存的草稿 · ' + label, async t => {
    const { a, b, dataRoot } = await pair(t, { async prepare(page) { await newChat(page); await delay(500) } })
    await sharedCard(a, b)
    await readyToType(a, b)
    const input = draft(a)
    if (original) await input.fill(original)
    await until('原来的草稿没到对方', async () => await draft(b).inputValue() === original, 2000)
    await input.click()
    await input.evaluate((node: HTMLTextAreaElement, from) => node.setSelectionRange(from, node.value.length), start)
    const cdp = await a.context().newCDPSession(a)
    await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
    for (const text of ['对方写的一', '对方写的二']) {
      await draft(b).fill(text)
      await until(text + '没有落盘', () => saved(dataRoot).includes(text), 1000)
    }
    await delay(200)
    assert.equal(await input.inputValue(), original.slice(0, start) + 'zhong')
    const stored = saved(dataRoot)
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
    await until('没有接回对方的草稿', async () => await input.inputValue() === '对方写的二')
    await delay(600)
    assert.equal(await draft(b).inputValue(), '对方写的二')
    assert.ok(saved(dataRoot) === stored, '取消组词改写了画布存档')
  })
}
