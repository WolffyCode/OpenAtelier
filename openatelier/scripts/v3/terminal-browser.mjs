/** Run against the built web app with a private login shell, data root and guard. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, guardClient, waitForEmpty } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { openDataRoot, readHostId } from '../../../packages/oa/backend-core/configuration/lib/root.js'
import { methods } from '../../../packages/oa/contracts/backend/lib/index.js'
import { openCanvas } from '../../../packages/oa/backend-core/layout/lib/index.js'
import { browserPages } from '../../../packages/oa/frontend/browser-test/lib/index.js'
import { deployment, discard } from '../../apps/web/tests/deployment.ts'

// The macOS headless shell otherwise rasterizes WebGL in SwiftShader on the CPU.
const newPage = browserPages(['--enable-gpu', '--use-gl=angle', '--use-angle=metal'])
const shell = `unset HISTFILE
unsetopt PROMPT_SP
PROMPT='ready[%?]>'
`

async function seed(dataRoot, count, home) {
  const hostId = readHostId(dataRoot)
  const { backend } = openCanvas(dataRoot, hostId)
  const { records, revision } = backend[methods.readLayout]().getSnapshot()
  const canvasId = records.find(row => row.type === 'layout').primary
  const edits = []
  const cards = {}
  for (let i = 0; i < count; i++) {
    const cardId = 'card' + i
    const id = 'term' + i
    const rect = { x: 30 + i % 3 * 910, y: 30 + Math.floor(i / 3) * 500, w: 890, h: 480 }
    edits.push({ id: cardId, add: { type: 'card', canvasId, rect } })
    edits.push({ id, add: { type: 'tab', cardId, hostId, order: 0, kind: 'oa:terminal', state: { cwd: home } } })
    cards[cardId] = { selected: id, z: i + 1 }
  }
  await backend[methods.editLayout]({ pageId: 'fixture', sequence: 1, baseRevision: revision, edits })
  const canvases = { [canvasId]: { hidden: false, camera: { x: 0, y: 0, zoom: 1 } } }
  await backend[methods.lastView]({ selected: canvasId, canvases, cards, reading: {} })
}

// Attach observers only to the copy served to this page. No debug API in the product bundle.
function observe() {
  // A render callback can run between frames. Post from the frame containing the
  // matching draw so the receiving task runs after Chromium has submitted it.
  const raf = window.requestAnimationFrame.bind(window)
  let drawing = false
  window.requestAnimationFrame = callback => raf(time => {
    drawing = true
    try { callback(time) } finally { drawing = false }
  })
  const channel = new MessageChannel()
  const submitted = []
  channel.port1.onmessage = () => submitted.shift()(performance.now())
  window.committed = callback => {
    function post() {
      submitted.push(callback)
      channel.port2.postMessage(null)
    }
    if (drawing) post()
    else raf(post)
  }
  window.panes = () => Array.from(document.querySelectorAll('.oa-terminal-screen'), node => node.pane)
  window.pane = index => document.querySelector('[data-oa-card="card' + index + '"] .oa-terminal-screen')?.pane
  window.observe = view => {
    const { terminal, element } = view
    const buffer = () => terminal.buffer.active
    const line = i => buffer().getLine(i)?.translateToString(true)
    const pane = element.pane = {
      terminal, line, buffer, paints: 0, writes: 0,
      current: () => line(buffer().baseY + buffer().cursorY),
      visible: () => Array.from({ length: terminal.rows }, (_, i) => line(buffer().viewportY + i)),
    }
    const write = terminal.write.bind(terminal)
    terminal.write = (text, done) => {
      const clock = window.clock
      if (clock && (!clock.target || clock.target === pane)) {
        const start = performance.now()
        clock.write ??= start
        const parsed = done
        done = () => {
          clock.parsed = performance.now()
          clock.parsing = (clock.parsing ?? 0) + clock.parsed - start
          parsed?.()
        }
      }
      pane.writes++
      pane.capture?.(text)
      write(text, done)
    }
    terminal.onRender(({ start, end }) => {
      const time = performance.now()
      pane.paints++
      pane.rendered = pane.current()
      window.painted?.(pane, start, end, time)
    })
  }
}

/**
 * @param t Node test context that owns cleanup.
 * @param count Number of initially visible terminals.
 * @returns The signed-in page and its disposable deployment directories.
 */
export async function session(t, count = 1) {
  assert.equal(process.env.PASEO_HOME, undefined)
  const root = realpathSync(mkdtempSync('/tmp/oa-term-'))
  let guard
  t.after(async () => {
    if (guard && alive(guard)) {
      await guardClient(guard.path).quit()
      assert.ok(await waitForEmpty(async () => !alive(guard), 20_000))
    }
    discard(root)
  })
  const home = join(root, 'home')
  mkdirSync(home, { mode: 0o700 })
  writeFileSync(join(home, '.zshrc'), shell)
  const { dataRoot, file, executablePath } = deployment(root, 'claude')
  const previous = process.env.OA_DATA_ROOT
  process.env.OA_DATA_ROOT = dataRoot
  try { await seed(openDataRoot(), count, home) } finally {
    if (previous === undefined) delete process.env.OA_DATA_ROOT
    else process.env.OA_DATA_ROOT = previous
  }
  const env = { HOME: home, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8', TMPDIR: root,
    PATH: executablePath + ':/usr/sbin:/sbin', OA_DATA_ROOT: dataRoot }
  const child = fork(new URL('./switch-launch.mjs', import.meta.url), [file], {
    cwd: root, env, execArgv: [], timeout: 100_000, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  let address
  child.once('message', reply => { guard = reply.guard; address = reply.url })
  const [code] = await once(child, 'close')
  assert.ok(!code && guard && address, '看守启动失败')
  const viewport = count > 1 ? { width: 3000, height: 1700 } : { width: 1440, height: 940 }
  const { page, errors } = await newPage({ viewport })
  t.after(async () => {
    await page.close()
    assert.equal(errors.length, 0, '页面异常')
  })
  page.setDefaultTimeout(15_000)
  await page.addInitScript(observe)
  await page.route('**/chat.js', async route => {
    const response = await route.fetch()
    const source = await response.text()
    const anchor = '.open(this.element);'
    assert.equal(source.split(anchor).length, 2)
    await route.fulfill({ response, body: source.replace(anchor, anchor + 'window.observe(this);') })
  })
  try { await page.goto(address) } catch { throw new Error('登录页未打开') }
  await page.getByRole('button', { name: '设置' }).first().waitFor()
  await page.waitForFunction(n => panes().length === n && panes().every(p => p.rendered === 'ready[0]>'), count)
  assert.equal(await page.locator('.xterm-screen > canvas:not([class])').count(), count, 'WebGL 未启用')
  const renderer = await page.evaluate(() => {
    const gl = document.querySelector('.xterm-screen > canvas:not([class])').getContext('webgl2')
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
  })
  console.log(JSON.stringify({ renderer }))
  assert.match(renderer, /Metal Renderer/, '需要在 Mac 上使用硬件 WebGL')
  return { page, home, dataRoot }
}

/** @param page Signed-in page. @param index Zero-based card number. */
export async function focus(page, index = 0) {
  await page.locator('[data-oa-card="card' + index + '"] .xterm-screen').click({ position: { x: 8, y: 8 } })
}
