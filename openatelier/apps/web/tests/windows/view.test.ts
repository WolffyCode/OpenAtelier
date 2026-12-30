import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { board, cards, pair, until, type Page } from './pair.ts'
import { createBoard, draft, newCard, newChat, readyToType, saved, seeded, selectBoard, tabs, zoom } from './actions.ts'

async function view(page: Page) {
  const scroll = await draft(page).evaluateAll(nodes => nodes.map(node => node.scrollTop))
  return page.evaluate(({ board, cards, zoom, scroll }) => ({
    scroll,
    board: document.querySelector(board)?.textContent,
    zoom: document.querySelector(zoom)?.textContent,
    bars: document.querySelectorAll('[data-bar]').length,
    cards: [...document.querySelectorAll<HTMLElement>(cards)].map(node => ({
      id: node.dataset.oaCard, focused: node.hasAttribute('data-focused'), maximized: node.hasAttribute('data-maximized'),
      selected: node.querySelector<HTMLElement>('.shownCardTab')?.dataset.tab,
      z: getComputedStyle(node).zIndex, rect: node.getBoundingClientRect().toJSON(),
    })),
  }), { board, cards, zoom, scroll })
}

for (const action of ['切画布', '缩放', '平移', '滚动', '切页签', '放大', '点卡片', '隐藏边栏'] as const) {
  test('02 各看各的，版本不变 · ' + action, async t => {
    const { a, b, dataRoot } = await pair(t, { async prepare(page) {
      if (action === '滚动') {
        await newChat(page)
      } else if (action === '切画布') await createBoard(page)
      else {
        await seeded(page)
        if (action === '切页签') await page.keyboard.press('Meta+Shift+KeyT')
        if (action === '点卡片') {
          await page.mouse.move(220, 120)
          await newCard(page)
        }
      }
      await delay(500)
    } })
    if (action === '滚动') {
      await readyToType(a, b)
      const text = '长草稿\n'.repeat(50)
      await draft(a).fill(text)
      await until('长草稿没有同步', async () => await draft(b).inputValue() === text, 2000)
    }
    await delay(350)
    const before = await view(a)
    const other = await view(b)
    const doc = saved(dataRoot)
    switch (action) {
      case '切画布': await selectBoard(a, '画布 1'); break
      case '缩放': await a.keyboard.press('Meta+Shift+Equal'); break
      case '平移': await a.keyboard.press('Meta+Shift+ArrowRight'); break
      case '切页签': await a.locator(tabs + '[aria-selected=false]').click(); break
      case '放大': await a.keyboard.press('Meta+Shift+Enter'); break
      case '点卡片': await a.locator(cards + ':not([data-focused]) [data-oa-head-blank]').click(); break
      case '隐藏边栏': await a.keyboard.press('Meta+Shift+Backslash'); break
      case '滚动': {
        const input = draft(a)
        await input.hover()
        const top = await input.evaluate(node => node.scrollTop)
        await a.mouse.wheel(0, top ? -240 : 240)
        await until('草稿没有滚动', async () => await input.evaluate(node => node.scrollTop) !== top)
        break
      }
    }
    await delay(1400)
    assert.notDeepEqual(await view(a), before, '本端操作没有改变画面')
    assert.deepEqual(await view(b), other, '另一边画面变了')
    assert.ok(saved(dataRoot) === doc, action + '改写了画布存档')
  })
}
