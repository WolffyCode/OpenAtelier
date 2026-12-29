import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { count } from '../pixels.ts'

/** A shown tab whose terminal runs and has drawn its first screen. */
async function terminal(t: TestContext, zoom = 1) {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.evaluate(async (zoom) => {
    const app = window.app = window.openTerminal(zoom)
    await app.backend.list([])
    await app.backend.list([app.info('one')])
    app.backend.last.push({ type: 'screen', sequence: 1, cols: 123, rows: 36, text: 'ready \x1b[32mgreen\x1b[0m\r\n$ ' })
    app.backend.last.push({ type: 'size', cols: 123, rows: 36, mine: true })
  }, zoom)
  await page.waitForFunction(() => window.app.backend.last.sent.some(sent => sent.type === 'processed'))
  const sent = () => page.evaluate(() => window.app.backend.last.sent.splice(0))
  const click = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  return { page, sent, click }
}

test('a shown tab starts a shell at its measured size, draws it, and sends what is typed', async (t) => {
  const { page, sent, click } = await terminal(t)
  assert.deepEqual(await page.evaluate(() => window.app.backend.calls), [{ id: 'oa:terminal.create',
    input: { id: 'one', cwd: '', shell: '', title: '', cols: 123, rows: 36 } }])
  assert.deepEqual(await sent(), [{ type: 'size', cols: 123, rows: 36 }, { type: 'processed', sequence: 1 }])
  assert.ok(count(PNG.sync.read(await capture(page, 'terminal')), '859900', 90, 4, 80, 34) > 30)
  await click('#card')
  await page.keyboard.type('ls')
  await page.keyboard.press('Enter')
  assert.deepEqual(await sent(), [{ type: 'enter' }, ...['l', 's', '\r'].map(text => ({ type: 'text', text }))])
})

test('the view takes the focus when asked; its search field belongs to it and other places do not', async (t) => {
  const { page, sent, click } = await terminal(t)
  await sent()
  await page.evaluate(() => window.app.view.focus!())
  assert.deepEqual(await sent(), [{ type: 'enter' }])
  await page.keyboard.press('Meta+KeyF')
  await page.keyboard.type('green')
  assert.equal(await page.locator('.oa-terminal-search input').inputValue(), 'green')
  await page.keyboard.press('Escape')
  assert.deepEqual(await sent(), [])
  await click('#outside')
  assert.deepEqual(await sent(), [{ type: 'leave' }])
})

test('a lost connection leaves the picture and drops the keys; the next stream redraws it with the focus', async (t) => {
  const { page, click } = await terminal(t)
  await click('#card')
  const before = await page.locator('#card').screenshot()
  await page.evaluate(async () => {
    window.app.backend.last.end('oa:error.offline')
    await window.app.backend.loseRoster('oa:error.offline')
  })
  await page.keyboard.type('lost')
  await page.waitForTimeout(100)
  assert.ok(before.equals(await page.locator('#card').screenshot()))
  const sent = await page.evaluate(async () => {
    const { backend, pool, tab, info, settle } = window.app
    pool.reconcile([tab('one')])
    await settle()
    await backend.list([info('one')])
    return backend.last.sent.splice(0)
  })
  assert.deepEqual(sent, [{ type: 'size', cols: 123, rows: 36 }, { type: 'enter' }])
  assert.deepEqual(await page.evaluate(() => [window.app.backend.attached.length, window.app.page.closed.length]), [2, 0])
})

test('⌘+ and ⌘0 change this tab only, store its size and lay the program out again', async (t) => {
  const { page, sent, click } = await terminal(t)
  await click('#card')
  await sent()
  await page.keyboard.press('Meta+Equal')
  await page.keyboard.press('Meta+Equal')
  const [first, second] = await sent()
  assert.ok(first?.type === 'size' && second?.type === 'size' && second.cols * second.rows < first.cols * first.rows && first.cols * first.rows < 123 * 36)
  assert.deepEqual(await page.evaluate(() => window.app.page.patches.at(-1)), { state: { fontSize: 14 } })
  await page.keyboard.press('Meta+Digit0')
  assert.deepEqual(await sent(), [{ type: 'size', cols: 123, rows: 36 }])
  assert.deepEqual(await page.evaluate(() => window.app.page.patches.at(-1)), { state: {} })
})

test('moving the tab to another card keeps its surface, stream and focus, and reports one size at the end', async (t) => {
  const { page, sent, click } = await terminal(t)
  await click('#card')
  await sent()
  const kept = await page.evaluate(async () => {
    const { view, root, backend } = window.app
    const canvas = root.querySelector('canvas')
    const { activeElement } = document
    const other = document.body.appendChild(document.createElement('div'))
    view.onDragStart!()
    other.moveBefore(root, null)
    root.style.width = '500px'
    for (let line = 0; line < 200; line++) backend.last.push({ type: 'output', sequence: line + 2, text: 'line ' + line + '\r\n' })
    await window.nextFrame()
    document.body.moveBefore(root, null)
    root.style.width = '710px'
    view.onDragEnd!()
    await window.nextFrame()
    return [canvas === root.querySelector('canvas'), document.activeElement === activeElement, backend.attached.length]
  })
  assert.deepEqual(kept, [true, true, 1])
  await page.waitForFunction(() => window.app.backend.last.sent.filter(item => item.type === 'processed').length === 200)
  const all = await sent()
  assert.deepEqual(all.filter(item => item.type === 'size'), [{ type: 'size', cols: 100, rows: 36 }])
  assert.deepEqual(all.filter(item => item.type === 'leave'), [])
})

test('a tab first shown on a canvas at 57% is drawn at 57% and keeps its columns', async (t) => {
  const { page, sent } = await terminal(t, 0.57)
  assert.deepEqual((await sent())[0], { type: 'size', cols: 123, rows: 36 })
  const raster = await page.evaluate(() => window.app.root.querySelector<HTMLElement>('.xterm-screen')!.offsetWidth)
  assert.ok(raster < 500, 'drawn at full size and scaled down')
  const grid = (await page.locator('.xterm-screen').boundingBox())!
  assert.ok(Math.abs(grid.width - 861 * 0.57) < 3)
})

test('text too large for one message is refused with a word, and typing goes on', async (t) => {
  const { page, sent, click } = await terminal(t)
  await click('#card')
  await sent()
  await page.evaluate(() => {
    const { attached } = window.app.backend
    const { sent } = attached.at(-1)!
    const push = sent.push.bind(sent)
    sent.push = (...items) => {
      if (items.some(item => item.type === 'text' && item.text.length > 1)) throw new Error('too large')
      return push(...items)
    }
    window.app.root.querySelector('textarea')!.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }),
      { clipboardData: { getData: () => 'long' } }))
  })
  await page.keyboard.type('a')
  assert.deepEqual(await page.evaluate(() => window.app.toasts), ['内容太大，没有粘贴'])
  assert.deepEqual(await sent(), [{ type: 'text', text: 'a' }])
})

test('hiding gives up the stream, showing takes the terminal back, and disposal leaves nothing', async (t) => {
  const { page } = await terminal(t)
  const result = await page.evaluate(async () => {
    const { view, backend, pool, settle, root } = window.app
    view.onHide!()
    const hidden = [backend.last.isReleased, root.querySelectorAll('.xterm').length]
    view.onShow!()
    await settle()
    const shown = [backend.attached.length, backend.calls.length, root.querySelectorAll('.xterm').length]
    view.dispose()
    pool.dispose()
    return [hidden, shown, [backend.last.isReleased, root.childElementCount, document.adoptedStyleSheets.length]]
  })
  assert.deepEqual(result, [[true, 0], [2, 1, 1], [true, 0, 0]])
})
