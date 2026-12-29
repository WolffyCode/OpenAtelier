import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, processes } from '@openatelier/backend-core-guard'
import { Shadow } from '../src/host/screen.ts'
import { capture, setup, until } from './helpers.ts'
import { screen, palette } from './screen-helpers.ts'

const capacity = 512 * 1024

test('持续刷屏，两端一快一慢各收完整 50 MiB，任一端不超过 512 KiB', async (t) => {
  const { shadow } = await screen(t, `
    for(0..51199) {print sprintf("%06d ",$_), "x" x 1015, "\\r\\n";}
    sysread STDIN,my $wait,1;
  `)
  const size = 50 * 1024 * 1024
  const source = createHash('sha256')
  for (let i = 0; i < 51_200; i++) source.update(`${String(i).padStart(6, '0')} ${'x'.repeat(1015)}\r\n`)
  const expected = source.digest('hex')
  async function subscribe(latency: number) {
    const hash = createHash('sha256')
    let count = 0
    let pending = 0
    let highest = 0
    let last = -1
    let screens = 0
    const view = await shadow.attach((frame) => {
      if (frame.type === 'size') return
      assert.ok(frame.sequence > last)
      last = frame.sequence
      const bytes = frame.type === 'output' ? Buffer.byteLength(frame.text) : 0
      if (frame.type === 'screen') screens++
      else hash.update(frame.text)
      count += bytes
      pending += bytes
      highest = Math.max(highest, pending)
      setTimeout(() => {
        pending -= bytes
        view.input({ type: 'processed', sequence: frame.sequence })
      }, latency)
    })
    return { view, count: () => count, check() {
      assert.equal(count, size)
      assert.equal(screens, 1)
      assert.equal(hash.digest('hex'), expected)
      assert.ok(highest <= capacity)
      console.log(`延迟 ${latency} ms：${count} 字节，最高未确认 ${highest}，SHA-256 ${expected}`)
    } }
  }
  const fast = await subscribe(0)
  const slow = await subscribe(15)
  fast.view.input({ type: 'text', text: '!' })
  await until(() => fast.count() >= size && slow.count() >= size, 40_000)
  fast.check()
  slow.check()
})

test('输出受阻仍能改尺寸、发 Ctrl+C，300 毫秒内停止', async (t) => {
  const app = await setup()
  const shell = app.open('interrupt')
  const shadow = new Shadow(shell.terminal, palette, 10_000, null)
  t.after(async () => {
    await shadow.dispose()
    await app.dispose()
  })
  await capture(shell)(/READY>/)
  const pause = t.mock.method(shell.terminal, 'pause')
  let total = 0
  let first = -1
  const active = await shadow.attach((frame) => {
    if (frame.type === 'screen') first = frame.sequence
    if (frame.type === 'output') total += Buffer.byteLength(frame.text)
  })
  active.input({ type: 'processed', sequence: first })
  active.input({ type: 'enter' })
  active.input({ type: 'text', text: 'yes\r' })
  await until(() => pause.mock.callCount() > 0)
  await delay(40)
  const before = total
  await delay(30)
  assert.equal(total, before)
  const table = processes()
  const foreground = table.get(table.get(shell.terminal.pid)!.foreground)!
  assert.equal(foreground.program, 'yes')
  assert.equal(foreground.parent, shell.terminal.pid)
  const start = performance.now()
  active.input({ type: 'size', cols: 101, rows: 25 })
  active.input({ type: 'text', text: '\x03' })
  await until(() => !alive(foreground), 1000)
  const elapsed = performance.now() - start
  assert.equal(shell.terminal.cols, 101)
  console.log(`停下 ${elapsed.toFixed(1)} ms，暂停时已发 ${total} 字节`)
  assert.ok(elapsed <= 300)
})
