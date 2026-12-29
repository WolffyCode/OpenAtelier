import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { CanvasCommand } from '../../src/index.ts'
import { openCanvas } from '../browser.ts'

async function open(t: TestContext, focus = '') {
  const canvas = await openCanvas({ focus })
  t.after(() => canvas.page.close())
  const { page } = canvas
  return {
    ...canvas,
    /** The tab whose content has the caret, or else a name for what has the focus. */
    caret: () => page.evaluate(async () => {
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame)
      const element = document.activeElement as HTMLElement
      return element.closest<HTMLElement>('[data-sample]')?.dataset.sample ?? element.dataset.tab ?? element.id
    }),
    command: (name: CanvasCommand) => page.evaluate((name) => { window.scene.controller.command(name) }, name),
    /** Go to a tab as the search does. */
    reveal: (card: string, tab: string) => page.evaluate(([card, tab]) => {
      window.scene.controller.reveal(card, tab)
    }, [card, tab] as const),
    setKind: (id: string, kind: 'oa:late' | 'oa:still' | 'oa:thrifty') => page.evaluate(([id, kind]) => {
      window.scene.sync({ cards: window.scene.saved.cards.map(card => ({
        ...card, tabs: card.tabs.map(tab => tab.id === id ? { ...tab, kind } : tab),
      })) })
    }, [id, kind] as const),
    /** A text field outside the canvas, as a name or the search. */
    async useOtherField() {
      await page.evaluate(() => {
        const field = document.createElement('input')
        field.id = 'other'
        field.style.cssText = 'position:fixed;top:0;left:0;z-index:9'
        document.body.append(field)
      })
      await page.locator('#other').click()
      await page.keyboard.type('写')
    },
    /** Longer than a click or a command counts as having just happened. */
    settle: () => page.waitForTimeout(1100),
  }
}

/** The middle of card B's right edge. */
async function edgeOf(canvas: Awaited<ReturnType<typeof open>>) {
  const { x, y, width, height } = await canvas.box('[data-oa-card="B"]')
  return { x: x + width - 1, y: y + height / 2 }
}

test('a component chosen in an empty tab gets the caret', async (t) => {
  const canvas = await open(t)
  await canvas.page.locator('[data-oa-card="B"] [data-oa-add-tab]').click()
  assert.equal(await canvas.caret(), '')
  await canvas.page.locator('.gridTile').click()
  const added = (await canvas.saved()).cards.find(card => card.id === 'B')!.selected
  assert.notEqual(added, 'b1')
  assert.equal(await canvas.caret(), added)
})

test('a tab gone to by its title, and the one shown after closing it, get the caret', async (t) => {
  const canvas = await open(t)
  await canvas.page.locator('[data-tab="a2"]').click()
  assert.equal(await canvas.caret(), 'a2')
  await canvas.command('closeTab')
  assert.equal(await canvas.caret(), 'a1')
  await canvas.command('reopenCard')
  await canvas.reveal('B', 'b1')
  assert.equal(await canvas.caret(), 'b1')
  await canvas.command('closeCard')
  assert.equal(await canvas.caret(), 'a1')
  await canvas.command('reopenCard')
  assert.equal(await canvas.caret(), 'b1')
})

test('a closed tab that was not the one read leaves the caret alone', async (t) => {
  const canvas = await open(t, 'B')
  await canvas.useOtherField()
  await canvas.page.evaluate(() => { document.querySelector<HTMLElement>('[data-tab="a2"] [data-oa-tab-close]')!.click() })
  assert.equal(await canvas.caret(), 'other')
})

test('a card gone to outside the view gets the caret when it arrives', async (t) => {
  const canvas = await open(t)
  await canvas.page.evaluate(() => {
    window.scene.sync({ cards: window.scene.saved.cards.map(card => card.id === 'B' ? { ...card, x: 6000 } : card) })
  })
  await canvas.reveal('B', 'b1')
  await canvas.page.waitForFunction(() => document.activeElement?.closest<HTMLElement>('[data-sample]')?.dataset.sample === 'b1')
})

test('a command given from a field in another card moves the caret, a tab opening by itself does not', async (t) => {
  const canvas = await open(t)
  await canvas.page.locator('[data-sample="b1"] textarea').click()
  await canvas.page.keyboard.type('写')
  await canvas.settle()
  await canvas.reveal('A', 'a2')
  assert.equal(await canvas.caret(), 'b1')
  await canvas.page.keyboard.press('Meta+Shift+KeyU')
  await canvas.reveal('A', 'a1')
  assert.equal(await canvas.caret(), 'a1')
})

test('typing or composing in another field is never interrupted', async (t) => {
  const canvas = await open(t)
  await canvas.useOtherField()
  await canvas.settle()
  const session = await canvas.page.context().newCDPSession(canvas.page)
  await session.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
  await canvas.reveal('A', 'a2')
  assert.equal(await canvas.caret(), 'other')
  await session.send('Input.insertText', { text: '拼' })
  assert.equal(await canvas.page.locator('#other').inputValue(), '写拼')
})

for (const way of ['a click', 'a key'] as const) {
  for (const input of ['typing', 'composing'] as const) {
    test(`a tab opening by itself right after ${way} into a field does not interrupt ${input}`, async (t) => {
      const canvas = await open(t)
      const { page } = canvas
      await page.evaluate(() => {
        const field = document.createElement('input')
        field.id = 'other'
        field.style.cssText = 'position:fixed;top:0;left:0;z-index:9'
        document.body.append(field)
        // As the shell opens its search.
        window.addEventListener('keydown', (event) => { if (event.metaKey && event.code === 'KeyF') field.focus() })
      })
      if (way === 'a click') await page.locator('#other').click()
      else await page.keyboard.press('Meta+Shift+KeyF')
      const session = await page.context().newCDPSession(page)
      if (input === 'typing') await page.keyboard.press('x')
      else await session.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
      await canvas.reveal('A', 'a2')
      assert.equal(await canvas.caret(), 'other')
      await session.send('Input.insertText', { text: '拼' })
      assert.equal(await page.locator('#other').inputValue(), input === 'typing' ? 'x拼' : '拼')
    })
  }
}

test('the arrow keys on the titles keep the focus there', async (t) => {
  const canvas = await open(t)
  await canvas.page.locator('[data-tab="a1"]').focus()
  await canvas.page.keyboard.press('ArrowRight')
  assert.equal(await canvas.caret(), 'a2')
  assert.equal(await canvas.page.evaluate(() => document.activeElement?.getAttribute('role')), 'tab')
  await canvas.page.keyboard.press('ArrowLeft')
  assert.equal((await canvas.saved()).cards[0]!.selected, 'a1')
})

test('a page that opens gives the caret to the card in focus only', async (t) => {
  assert.equal(await (await open(t, 'A')).caret(), 'a1')
  assert.equal(await (await open(t)).caret(), '')
})

test('content that shows because of a drag, a zoom, a pan or another canvas does not take the caret', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  const from = await canvas.headAt('B')
  await canvas.drag(from, { x: from.x - 40, y: from.y + 60 })
  await page.mouse.up()
  assert.equal(await canvas.caret(), '')
  await page.evaluate(() => { window.scene.controller.zoomTo(0.2) })
  await page.waitForTimeout(500)
  await page.evaluate(() => { window.scene.controller.zoomTo(1) })
  await page.waitForTimeout(500)
  assert.equal(await canvas.caret(), '')
  await canvas.command('revealFocused')
  await page.waitForTimeout(500)
  assert.equal(await canvas.caret(), '')
  await page.evaluate(() => {
    const { cards } = window.scene.saved
    window.scene.sync({ id: 'other-canvas', focus: 'A', cards })
  })
  assert.equal(await canvas.caret(), '')
})

test('clicking the blank header keeps typing in the same field at the same position', async (t) => {
  const { page } = await open(t)
  const field = page.locator('[data-sample="b1"] textarea')
  await field.fill('ab')
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-oa-card="B"] [data-oa-head-blank]').click()
  await page.keyboard.press('x')
  assert.equal(await field.inputValue(), 'axb')
})

test('double clicks on the blank header still maximize and restore the card while typing', async (t) => {
  const { page, saved, box, caret } = await open(t)
  const card = '[data-oa-card="B"]'
  const original = await box(card)
  await page.locator('[data-sample="b1"] textarea').fill('a')
  for (const maximized of [true, false]) {
    assert.equal(await caret(), 'b1')
    await page.locator(card + ' [data-oa-head-blank]').dblclick()
    assert.equal(!!(await saved()).cards.find(item => item.id === 'B')!.maximized, maximized)
    await page.locator(card + '[data-resizing]').waitFor({ state: 'detached' })
    const current = await box(card)
    if (maximized) assert.ok(current.width > original.width && current.height > original.height)
    else assert.deepEqual(current, original)
  }
  await page.keyboard.press('x')
  assert.equal(await page.locator('[data-sample="b1"] textarea').inputValue(), 'ax')
})

test('clicking the blank header while typing still dismisses an open menu', async (t) => {
  const { page, caret } = await open(t)
  const field = page.locator('[data-sample="b1"] textarea')
  await page.evaluate(() => { window.openFieldMenu() })
  await field.focus()
  assert.equal(await caret(), 'b1')
  assert.equal(await page.locator('.oa-menu').count(), 1)
  await page.locator('[data-oa-card="B"] [data-oa-head-blank]').click()
  assert.equal(await page.locator('.oa-menu').count(), 0)
  await page.keyboard.press('x')
  assert.match(await field.inputValue(), /x/)
})

for (const way of ['clicking the blank header', 'panning the canvas'] as const) {
  test(`${way} while a tab is being renamed stores the name`, async (t) => {
    const canvas = await open(t)
    const { page } = canvas
    await page.locator('[data-tab="b1"]').click({ button: 'right' })
    await page.locator('.oa-menu').getByText('重命名').dispatchEvent('click')
    await page.locator('.cardNameField input').fill('new name')
    if (way === 'clicking the blank header') {
      const { x, y, width, height } = await canvas.box('[data-oa-card="B"] .head')
      await page.mouse.click(x + width - 120, y + height / 2)
    } else {
      await page.keyboard.down('Shift')
      await page.keyboard.down('Meta')
      await canvas.drag({ x: 1100, y: 100 }, { x: 1070, y: 100 })
      await page.mouse.up()
      await page.keyboard.up('Meta')
      await page.keyboard.up('Shift')
    }
    assert.equal(await page.locator('.cardNameField').count(), 0)
    assert.equal((await canvas.saved()).cards.find(card => card.id === 'B')!.tabs[0]!.name, 'new name')
  })
}

test('panning from blank canvas or another card keeps typing in the original field', async (t) => {
  const canvas = await open(t, 'A')
  const { page } = canvas
  const field = page.locator('[data-sample="b1"] textarea')
  await field.fill('a')
  for (const place of ['canvas', 'tab']) {
    const from = place === 'canvas' ? { x: 1100, y: 100 } : await canvas.tabAt('a1')
    const before = (await canvas.saved()).camera.x
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await canvas.drag(from, { x: from.x - 30, y: from.y })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    assert.equal((await canvas.saved()).camera.x, before + 30)
    await page.keyboard.press('x')
  }
  assert.equal(await field.inputValue(), 'axx')
})

for (const way of ['its header', 'its edge', 'its header, then Escape'] as const) {
  test(`a card dragged by ${way} gives the caret back to where it was`, async (t) => {
    const canvas = await open(t)
    const { page } = canvas
    await page.locator('[data-sample="b1"] textarea').click()
    await page.keyboard.type('写')
    // A component may keep its field in a root of its own, and have several.
    await page.evaluate(() => {
      const host = document.createElement('div')
      document.querySelector('[data-sample="b1"]')!.append(host)
      const field = document.createElement('input')
      host.attachShadow({ mode: 'open' }).append(field)
      field.focus()
    })
    const from = way === 'its edge' ? await edgeOf(canvas) : await canvas.headAt('B')
    await canvas.drag(from, { x: from.x + 40, y: from.y + 60 })
    if (way === 'its header, then Escape') await page.keyboard.press('Escape')
    await page.mouse.up()
    const [before, after] = [{ x: 640, w: 420 }, (await canvas.saved()).cards.find(card => card.id === 'B')!]
    assert.equal(after.x !== before.x || after.w !== before.w, way !== 'its header, then Escape')
    await page.keyboard.type('on')
    assert.equal(await page.evaluate(() => {
      const host = document.querySelector('[data-sample="b1"]')!.lastElementChild!
      return host.shadowRoot!.querySelector('input')!.value
    }), 'on')
  })
}

test('a card dragged while the user is in another gets no caret', async (t) => {
  const canvas = await open(t)
  await canvas.page.locator('[data-sample="a1"] textarea').click()
  const from = await canvas.headAt('B')
  await canvas.drag(from, { x: from.x + 40, y: from.y + 60 })
  await canvas.page.mouse.up()
  assert.equal(await canvas.caret(), '')
})

test('a tab dragged into another card, or out into its own, gets the caret', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  const from = await canvas.tabAt('a2')
  await canvas.drag(from, await canvas.headAt('B'))
  // Longer than a card has to stay over a header to merge.
  await page.waitForTimeout(260)
  await page.mouse.up()
  assert.equal((await canvas.saved()).cards.find(card => card.id === 'B')!.tabs.length, 2)
  assert.equal(await canvas.caret(), 'a2')
  await page.mouse.click(1200, 60)
  assert.equal(await canvas.caret(), '')
  const tab = await canvas.tabAt('a2')
  await canvas.drag(tab, { x: tab.x + 40, y: tab.y + 330 })
  await page.mouse.up()
  assert.equal((await canvas.saved()).cards.length, 3)
  // The drag ends when the new card has opened.
  await page.waitForTimeout(400)
  assert.equal(await canvas.caret(), 'a2')
})

test('a hidden tab that draws its content only after the drag gets the caret then', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  await canvas.setKind('a2', 'oa:thrifty')
  await page.locator('[data-tab="a2"]').click()
  assert.equal(await canvas.caret(), 'a2')
  await page.locator('[data-tab="a1"]').click()
  const from = await canvas.tabAt('a2')
  await canvas.drag(from, { x: from.x + 40, y: from.y + 330 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  assert.equal(await canvas.caret(), 'a2')
})

test('a key outside a field leaves the caret reserved for content that comes late', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  await canvas.setKind('a2', 'oa:late')
  await canvas.reveal('A', 'a2')
  assert.equal(await canvas.caret(), '')
  await page.keyboard.press('x')
  await page.evaluate(() => { window.scene.arrive() })
  assert.equal(await canvas.caret(), 'a2')
  await page.keyboard.press('y')
  assert.match(await page.locator('[data-sample="a2"] textarea').inputValue(), /y/)
})

for (const elsewhere of ['nowhere', 'a click', 'typing'] as const) {
  test(`content that comes late gets the caret unless the user went on: ${elsewhere}`, async (t) => {
    const canvas = await open(t)
    await canvas.setKind('a2', 'oa:late')
    if (elsewhere === 'typing') await canvas.useOtherField()
    await canvas.reveal('A', 'a2')
    assert.notEqual(await canvas.caret(), 'a2')
    if (elsewhere === 'a click') await canvas.page.mouse.click(1200, 60)
    if (elsewhere === 'typing') await canvas.page.keyboard.type('字')
    await canvas.page.evaluate(() => { window.scene.arrive() })
    const expected = { nowhere: 'a2', 'a click': '', typing: 'other' }
    assert.equal(await canvas.caret(), expected[elsewhere])
  })
}

test('a component that takes no caret is passed over', async (t) => {
  const canvas = await open(t)
  await canvas.setKind('a2', 'oa:still')
  await canvas.reveal('A', 'a2')
  assert.equal(await canvas.caret(), '')
  assert.deepEqual(canvas.errors, [])
})
