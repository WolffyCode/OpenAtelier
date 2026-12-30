import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openPage } from '../browser.ts'

for (const gpu of [true, false]) {
  test(`放大时旧网格被外框完全挡住，恢复绘制后每帧的字格比例不变，GPU=${gpu}`, { timeout: 15_000 }, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    await page.setViewportSize({ width: 1880, height: 724 })
    const result = await page.evaluate(async (gpu) => {
      const frame = document.body.appendChild(document.createElement('div'))
      frame.style.cssText = 'overflow:clip;width:480px;height:360px'
      const host = frame.appendChild(document.createElement('div'))
      host.style.cssText = 'width:480px;height:322px'
      const sizes: number[][] = []
      const view = new window.TerminalScreen(host, {
        gpu, onText() {}, onSize: (cols, rows) => sizes.push([cols, rows]),
      })
      await view.screen(67, 18, 'Thought 终端窗口')
      const grid = host.querySelector<HTMLElement>('.xterm-screen')!
      // A second IntersectionObserver can fire before xterm's own callback in the same frame.
      const { _renderService: renderer } = (view.terminal as typeof view.terminal & {
        _core: { _renderService: { _isPaused: boolean } }
      })._core
      // At its final width the content is centered. The old grid is now wholly to the left of the frame.
      host.style.cssText = 'width:1880px;height:684px;margin-left:calc(50% - 940px)'
      while (!renderer._isPaused) await window.nextFrame()
      const atResize: number[][] = []
      view.terminal.onResize(({ cols, rows }) => atResize.push([cols, rows, grid.offsetWidth, grid.offsetHeight]))
      await view.size(267, 40)
      const motion = frame.animate([{ width: '480px' }, { width: '1880px' }], { duration: 240, fill: 'forwards' })
      while (renderer._isPaused) await window.nextFrame()
      const samples = []
      do {
        await window.nextFrame()
        const box = grid.getBoundingClientRect()
        samples.push([box.width / view.terminal.cols, box.height / view.terminal.rows])
      } while (motion.playState !== 'finished')
      const canvas = !!grid.querySelector('canvas:not([class])')
      view.dispose()
      return { samples, sizes, canvas, atResize }
    }, gpu)
    assert.equal(result.canvas, gpu)
    assert.deepEqual(result.atResize, [[267, 40, 469, 306]])
    assert.deepEqual(result.sizes, [[67, 18], [267, 40]])
    for (const [w, h] of result.samples) {
      assert.ok(Math.abs(w! / h! - 7 / 17) < 0.001, '字格 ' + w + ' × ' + h)
      assert.deepEqual([w, h], [7, 17])
    }
  })
}

test('放大、还原直接按最终倍数画，反向时取消尚未落下的滚轮缩放', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(() => {
    const view = new window.TerminalViewport(document.body, {
      onSize() {}, onText() {},
      attach(screen) { window.screenView = screen; return () => {} },
    })
    view.onZoom(0.57)
    view.onShow()
    const font = () => window.screenView.terminal.options.fontSize
    const sizes = [font()]
    view.onZoom(0.75)
    sizes.push(font())
    view.onZoom(1, 'resize')
    sizes.push(font())
    view.onZoom(1.4, 'resize')
    sizes.push(font())
    view.onZoom(1, 'resize')
    sizes.push(font())
    view.dispose()
    return sizes
  })
  assert.deepEqual(result, [12 * 0.57, 12 * 0.57, 12, 12 * 1.4, 12])
})
