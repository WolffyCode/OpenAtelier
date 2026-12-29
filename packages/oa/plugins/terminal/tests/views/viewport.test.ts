import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { count } from '../pixels.ts'
import { recordings } from '../recordings.ts'
import type { TerminalViewport } from '../../src/client/views/screen/viewport.ts'

declare global {
  interface Window {
    TerminalViewport: typeof TerminalViewport
    viewport: TerminalViewport
    sizes: number[][]
    mouseData: string[]
  }
}

for (const gpu of [true, false]) {
  for (const scale of [0.57, 0.7, 0.9, 1, 1.4, 2]) {
    test(`cell targeting at ${Math.round(scale * 100)}%, gpu=${gpu}`, async (t) => {
      const page = await openPage()
      t.after(() => page.close())
      await page.setViewportSize({ width: Math.ceil(871 * scale), height: Math.ceil(616 * scale) })
      await page.evaluate(async ({ gpu, scale, recording }) => {
        const host = document.body.appendChild(document.createElement('div'))
        host.style.cssText = `width:871px;height:616px;transform-origin:0 0;transform:scale(${scale})`
        window.mouseData = []
        window.sizes = []
        const view = window.screenView = new window.TerminalScreen(host, {
          gpu, onText: text => window.mouseData.push(text), onSize: (cols, rows) => window.sizes.push([cols, rows]),
        })
        await view.screen(123, 36, recording.raw)
        view.setScale(scale)
      }, { gpu, scale, recording: recordings.shell })
      await page.waitForFunction(s => window.screenView.terminal.options.fontSize === 12 * s, scale, { timeout: 1500 })
      const rect = await page.locator('.xterm-screen').boundingBox()
      assert.ok(rect)
      assert.ok(rect.x + rect.width <= Math.ceil(871 * scale))
      assert.ok(rect.y + rect.height <= Math.ceil(616 * scale))
      const x = (col: number) => rect.x + rect.width / 123 * col
      const y = (row: number) => rect.y + rect.height / 36 * (row + 0.5)
      await page.mouse.dblclick(x(2.5), y(2))
      assert.equal(await page.evaluate(() => window.screenView.terminal.getSelection()), '4c361df')
      await page.mouse.move(x(8.1), y(2))
      await page.mouse.down()
      await page.mouse.move(x(20.9), y(2), { steps: 4 })
      await page.mouse.up()
      assert.equal(await page.evaluate(() => window.screenView.terminal.getSelection()), '(HEAD -> feat')
      if (gpu) await capture(page, 'zoom-' + Math.round(scale * 100))
      await page.evaluate(() => window.screenView.output('\x1b[?1000h\x1b[?1006h'))
      for (const [col, row] of [[0, 0], [59, 18], [118, 34]] as const) await page.mouse.click(x(col + 0.5), y(row))
      const data = await page.evaluate(() => [window.mouseData, window.sizes,
        window.screenView.terminal.cols, window.screenView.terminal.rows])
      assert.deepEqual(data, [['\x1b[<0;1;1M', '\x1b[<0;1;1m', '\x1b[<0;60;19M', '\x1b[<0;60;19m', '\x1b[<0;119;35M', '\x1b[<0;119;35m'],
        [[123, 36]], 123, 36])
    })
  }
}

test('20 visible surfaces, 12 WebGL contexts, 50 hide and show cycles and full release', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 1200, height: 700 })
  const result = await page.evaluate(async () => {
    let attached = 0
    let detached = 0
    const hosts = Array.from({ length: 20 }, (_, index) => {
      const host = document.body.appendChild(document.createElement('div'))
      host.style.cssText = `position:absolute;left:${index % 4 * 300}px;top:${Math.floor(index / 4) * 140}px;width:300px;height:140px`
      return new window.TerminalViewport(host, {
        onText() {}, onSize() {},
        attach(view) {
          attached++
          void view.screen(40, 8, 'Terminal ' + (index + 1) + '\r\n\x1b[32mREADY\x1b[0m')
          return () => { detached++ }
        },
      })
    })
    const counts = () => [document.querySelectorAll('.xterm-screen > canvas:not([class])').length,
      document.querySelectorAll('.xterm-rows').length, attached - detached]
    for (const host of hosts) host.onShow()
    const initial = counts()
    const seen = new Set<string>()
    const first = hosts[0]!
    let released = 0
    for (let i = 0; i < 50; i++) {
      const canvas = document.querySelector<HTMLCanvasElement>('.xterm-screen > canvas:not([class])')!
      const gl = canvas.getContext('webgl2')!
      first.onHide()
      if (gl.isContextLost()) released++
      first.onShow()
      await window.nextFrame()
      seen.add(String(counts()))
    }
    await window.nextFrame()
    await window.nextFrame()
    Object.assign(window, { release: () => { for (const host of hosts) host.dispose(); return counts() } })
    return { initial, seen: [...seen], attached, detached, released }
  })
  assert.deepEqual(result, { initial: [12, 8, 20], seen: ['12,8,20'], attached: 70, detached: 50, released: 50 })
  const image = PNG.sync.read(await capture(page, 'twenty'))
  for (let i = 0; i < 20; i++) {
    const x = (i % 4) * 600 + 10
    const y = Math.floor(i / 4) * 280 + 4
    assert.ok(count(image, '839496', x, y, 165, 34) > 20, 'title ' + i)
    assert.ok(count(image, '859900', x, y + 34, 70, 34) > 20, 'output ' + i)
  }
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'release')()), [0, 0, 0])
})

test('drag freezes size, zoom and visibility until settled; cancelled resize is silent', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const host = document.body.appendChild(document.createElement('div'))
    host.style.cssText = 'width:871px;height:616px'
    const sizes: number[][] = []
    let detached = 0
    const viewport = new window.TerminalViewport(host, {
      onText() {}, onSize: (cols, rows) => sizes.push([cols, rows]),
      attach(screen) { window.screenView = screen; return () => { detached++ } },
    })
    viewport.onShow()
    const canvas = host.querySelector('canvas')
    const terminal = window.screenView.terminal
    const settle = () => new Promise(resolve => setTimeout(resolve, 190))
    terminal.focus()
    const dest = document.body.appendChild(document.createElement('div'))
    viewport.onZoom(1.4)
    viewport.onDragStart()
    viewport.onHide()
    dest.moveBefore(host, null)
    host.style.width = '710px'
    viewport.onZoom(2)
    await settle()
    const during = [sizes.length, detached, terminal.options.fontSize, !!canvas && canvas === host.querySelector('canvas'),
      document.activeElement === terminal.textarea]
    viewport.onShow()
    viewport.onDragEnd()
    const immediately = terminal.options.fontSize
    await settle()
    const settled = terminal.options.fontSize
    viewport.onDragStart()
    host.style.width = '550px'
    await window.nextFrame()
    host.style.width = '710px'
    viewport.onDragEnd()
    await window.nextFrame()
    viewport.dispose()
    return { during, immediately, settled, sizes, detached }
  })
  assert.deepEqual(result, { during: [1, 0, 12, true, true], immediately: 12, settled: 24, sizes: [[123, 36], [100, 36]], detached: 1 })
})

test('first showing while dragged waits for the final connected host', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const host = document.createElement('div')
    const sizes: number[][] = []
    const viewport = new window.TerminalViewport(host, {
      onSize: (cols, rows) => sizes.push([cols, rows]), onText() {}, attach() { return () => {} },
    })
    viewport.onDragStart()
    viewport.onShow()
    const before = [host.clientWidth, host.clientHeight, host.childElementCount, sizes.length]
    document.body.append(host)
    host.style.cssText = 'width:871px;height:616px'
    await window.nextFrame()
    const during = [host.childElementCount, sizes.length]
    viewport.onDragEnd()
    await window.nextFrame()
    const after = [host.childElementCount, sizes]
    viewport.dispose()
    return [before, during, after]
  })
  assert.deepEqual(result, [[0, 0, 0, 0], [0, 0], [1, [[123, 36]]]])
})

test('live renderer switches preserve grid, focus, output and selection', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    const view = window.screenView = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    await view.screen(123, 36, 'select \x1b[38;2;221;104;34m终端测试')
    view.terminal.focus()
    view.terminal.select(0, 0, 6)
  })
  for (const gpu of [false, true]) {
    const state = await page.evaluate(async (enabled) => {
      const view = window.screenView
      view.setGPU(enabled)
      await window.nextFrame()
      await window.nextFrame()
      return [!!view.element.querySelector('.xterm-rows'), document.activeElement === view.terminal.textarea,
        view.terminal.getSelection(), view.terminal.cols, view.terminal.rows]
    }, gpu)
    assert.deepEqual(state, [!gpu, true, 'select', 123, 36])
    assert.ok(count(PNG.sync.read(await page.screenshot()), 'dd6822', 108, 4, 112, 34) > 30)
  }
})

test('rapid changes redraw only at the last scale, including small canvas zoom', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const view = new window.TerminalScreen(document.body, { gpu: false, onText() {}, onSize() {} })
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    view.setScale(1.4)
    await wait(100)
    view.setScale(0.57)
    await wait(95)
    const intermediate = view.terminal.options.fontSize
    await wait(100)
    const final = view.terminal.options.fontSize
    for (const scale of [0.1, 0.25, 0.57, 1.4, 2]) {
      view.setScale(scale)
      await wait(180)
      for (let size = 8; size <= 32; size++) {
        view.setFont('Monaco', size)
        if (view.terminal.options.fontSize !== size * scale) throw new Error('Unexpected scale')
      }
    }
    view.dispose()
    return [intermediate, final]
  })
  assert.deepEqual(result, [12, 12 * 0.57])
})

for (const gpu of [true, false]) {
  test(`zoom keeps logical width and height at eleven scales, gpu=${gpu}`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const errors = await page.evaluate(async (gpu) => {
      const host = document.body.appendChild(document.createElement('div'))
      host.style.cssText = 'width:871px;height:616px;transform-origin:0 0'
      const view = new window.TerminalScreen(host, { gpu, onSize() {}, onText() {} })
      await view.screen(123, 36, 'sample')
      const results = []
      for (const scale of [0.5, 0.57, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 2]) {
        host.style.transform = `scale(${scale})`
        view.setScale(scale)
        await new Promise(resolve => setTimeout(resolve, 180))
        const grid = host.querySelector<HTMLElement>('.xterm-screen')!
        const rect = grid.getBoundingClientRect()
        const width = Math.round(Math.round(7 * scale * devicePixelRatio) * 123 / devicePixelRatio)
        const height = Math.round(Math.round(17 * scale * devicePixelRatio) * 36 / devicePixelRatio)
        if (grid.offsetWidth !== width || grid.offsetHeight !== height) throw new Error('Incorrect raster grid at ' + scale)
        results.push([Math.abs(rect.width / (861 * scale) - 1), Math.abs(rect.height / (612 * scale) - 1)])
      }
      return results
    }, gpu)
    console.log('max grid error', gpu, Math.max(...errors.flat()))
    assert.ok(errors.flat().every(n => n <= 0.005))
  })

  for (const scale of [0.57, 1, 1.4, 2]) {
    test(`mouse coordinates across a pending zoom ${scale}, gpu=${gpu}`, async (t) => {
      const page = await openPage()
      t.after(() => page.close())
      await page.setViewportSize({ width: 1760, height: 1240 })
      await page.evaluate(async (gpu) => {
        const host = document.body.appendChild(document.createElement('div'))
        host.style.cssText = 'width:871px;height:616px;transform-origin:0 0'
        window.mouseData = []
        const view = window.screenView = new window.TerminalScreen(host, {
          gpu, onSize() {}, onText: text => window.mouseData.push(text),
        })
        const data = Array.from({ length: 36 }, (_, i) => ' '.repeat(56) + 'R' + i + 'C08').join('\r\n')
        await view.screen(123, 36, data)
      }, gpu)
      const zoom = (target: number) => page.evaluate((target) => {
        const view = window.screenView
        view.element.parentElement!.style.transform = `scale(${target})`
        view.setScale(target)
      }, target)
      const dimensions = async () => {
        const rect = (await page.locator('.xterm-screen').boundingBox())!
        return { x: (col: number) => rect.x + col * rect.width / 123, y: rect.y + 18.5 * rect.height / 36 }
      }
      const selection = () => page.evaluate(() => window.screenView.terminal.getSelection())
      const resize = async (phase: string) => {
        if (phase === 'moving') await zoom(scale === 1.4 ? 0.7 : 1.4)
        await zoom(scale)
        if (phase === 'settled') await page.waitForFunction(s => window.screenView.terminal.options.fontSize === s * 12, scale)
      }
      for (const phase of ['first', 'moving', 'settled']) {
        await resize(phase)
        const grid = await dimensions()
        await page.mouse.dblclick(grid.x(59.5), grid.y)
        assert.equal(await selection(), 'R18C08', phase + ' double click')
        await resize(phase)
        await page.mouse.move(grid.x(56.1), grid.y)
        await page.mouse.down()
        await page.mouse.move(grid.x(61.9), grid.y)
        await page.mouse.up()
        assert.equal(await selection(), 'R18C08', phase + ' drag')
        await page.evaluate(() => window.screenView.output('\x1b[?1000h\x1b[?1006h'))
        await resize(phase)
        await page.mouse.click(grid.x(59.5), grid.y)
        assert.deepEqual(await page.evaluate(() => window.mouseData.splice(0)), ['\x1b[<0;60;19M', '\x1b[<0;60;19m'], phase + ' report')
        await page.evaluate(() => window.screenView.output('\x1b[?1000l\x1b[?1006l'))
      }
      const target = scale === 1 ? 0.57 : 1
      await zoom(target)
      const before = await dimensions()
      await page.mouse.move(before.x(56.1), before.y)
      await page.mouse.down()
      assert.equal(await page.evaluate(() => window.screenView.terminal.options.fontSize), target * 12)
      const after = await dimensions()
      await page.mouse.move(after.x(61.9), after.y)
      await page.mouse.up()
      assert.equal(await selection(), 'R18C08', 'drag started before the pending redraw')
    })
  }
}

for (const gpu of [true, false]) {
  // xterm ends a selection at the line edge once the pointer is below the height it last drew.
  for (const [from, to, row] of [[0.57, 0.7, 34], [0.57, 1, 34], [1, 1.4, 34], [1, 2, 18]] as const) {
    test(`press before the redraw selects one word, ${from} to ${to}, row ${row + 1}, gpu=${gpu}`, async (t) => {
      const page = await openPage()
      t.after(() => page.close())
      await page.setViewportSize({ width: 1760, height: 1240 })
      await page.evaluate(async ({ gpu, from }) => {
        const host = document.body.appendChild(document.createElement('div'))
        host.style.cssText = `width:871px;height:616px;transform-origin:0 0;transform:scale(${from})`
        const view = window.screenView = new window.TerminalScreen(host, { gpu, onSize() {}, onText() {} }, from)
        const line = ' '.repeat(56) + 'TARGET' + ' '.repeat(10) + 'AFTER'
        await view.screen(123, 36, Array(36).fill(line).join('\r\n'))
      }, { gpu, from })
      await page.evaluate((to) => {
        window.screenView.element.parentElement!.style.transform = `scale(${to})`
        window.screenView.setScale(to)
      }, to)
      const rect = (await page.locator('.xterm-screen').boundingBox())!
      const y = rect.y + (row + 0.5) * rect.height / 36
      await page.mouse.move(rect.x + 56.1 * rect.width / 123, y)
      await page.mouse.down()
      const font = await page.evaluate(() => window.screenView.terminal.options.fontSize)
      await page.mouse.move(rect.x + 61.9 * rect.width / 123, y)
      const selected = await page.evaluate(() => window.screenView.terminal.getSelection())
      await page.mouse.up()
      assert.deepEqual([font, selected], [12 * to, 'TARGET'])
    })
  }
}

test('first visible frame uses the last zoom received while hidden or dragging', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const fonts = await page.evaluate(async () => {
    const first: number[] = []
    const viewport = new window.TerminalViewport(document.body, {
      onSize() {}, onText() {}, attach(view) {
        first.push(view.terminal.options.fontSize!)
        const drawn = view.terminal.onRender(() => { first.push(view.terminal.options.fontSize!); drawn.dispose() })
        void view.screen(123, 36, 'visible')
        return () => drawn.dispose()
      },
    })
    viewport.onZoom(0.57)
    viewport.onShow()
    await window.nextFrame()
    await window.nextFrame()
    viewport.onHide()
    viewport.onDragStart()
    viewport.onZoom(0.7)
    viewport.onShow()
    viewport.onZoom(1.4)
    viewport.onDragEnd()
    await window.nextFrame()
    await window.nextFrame()
    return first
  })
  assert.deepEqual(fonts, [12 * 0.57, 12 * 0.57, 12 * 1.4, 12 * 1.4])
})

test('xterm 6.0.0 exposes both mouse operations and installs their class handlers once', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(() => {
    const raw = new window.RawTerminal()
    raw.open(document.body.appendChild(document.createElement('div')))
    const proto = Object.getPrototypeOf(Reflect.get(raw, '_core')._mouseService)
    const read = () => [proto.getCoords, proto.getMouseReportCoords]
    const before = read()
    const options = { gpu: false, onText() {}, onSize() {} }
    const one = new window.TerminalScreen(document.body, options)
    const after = read()
    const two = new window.TerminalScreen(document.body, options)
    return before.map((fn, i) => [typeof fn, fn.length, after[i] !== fn, read()[i] === after[i],
      [one, two].every(view => Object.getPrototypeOf(Reflect.get(view.terminal, '_core')._mouseService) === proto)])
  })
  assert.deepEqual(result, [['function', 5, true, true, true], ['function', 2, true, true, true]])
})
