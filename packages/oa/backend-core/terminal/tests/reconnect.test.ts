import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import headless from '@xterm/headless'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { Watcher, windowBytes } from '../src/host/watcher.ts'
import { capture, until } from './helpers.ts'
import { screen, watch } from './screen-helpers.ts'

const twoParts = 'print "ONE"; sysread STDIN,my $a,1; print "TWO"; sysread STDIN,my $b,1;'

function body(frames: TerminalDown[]) {
  return frames.filter(frame => frame.type !== 'size').map(frame => frame.text).join('')
}

test('整屏复原光标显隐和形状、鼠标格式、滚动区并恢复光标位置', async (t) => {
  const { shadow } = await screen(t, `
    print "\\e[2J\\e[H\\e[?25l\\e[?1002h\\e[?1006h\\e[?1h\\e[?2004h\\e[?1004h\\e[5 q\\e[3;9r\\e[7;2HHELLO";
    sysread STDIN,my $wait,1;
  `)
  const frames: TerminalDown[] = []
  const input = await watch(shadow, 0, frame => frames.push(frame))
  input.input({ type: 'text', text: '!' })
  await until(() => body(frames).includes('HELLO'))
  const next: TerminalDown[] = []
  await shadow.attach(frame => next.push(frame))
  const text = body(next)
  for (const code of ['?25l', '?1002h', '?1006h', '?1h', '?2004h', '?1004h', '5 q', '3;9r']) {
    assert.ok(text.includes(`\x1b[${code}`), code)
  }
  const mirror = new headless.Terminal({ cols: 100, rows: 24, allowProposedApi: true })
  await new Promise<void>(resolve => mirror.write(text, resolve))
  assert.equal(mirror.buffer.active.cursorX, 6)
  assert.equal(mirror.buffer.active.cursorY, 6)
  mirror.dispose()
})

for (const [name, left, right] of [
  ['CSI', '\x1b[3', '1m'], ['OSC', '\x1b]2;abc', 'def\x07'], ['DCS', '\x1bP+q12', '34\x1b\\'],
  ['OSC 终止符', '\x1b]2;foo\x1b', '\\'], ['DCS 终止符', '\x1bP+q12\x1b', '\\'],
] as const) {
  test(`接在半条 ${name} 处，两个窗口都只有 AB`, async (t) => {
    const bytes = (value: string) => Buffer.from(value).toString('hex')
    const { shadow, shell } = await screen(t, `
      print "\\e[2J\\e[HA",pack('H*','${bytes(left)}');sysread STDIN,my $a,1;
      print pack('H*','${bytes(right)}'),"B";sysread STDIN,my $b,1;
    `)
    const original: TerminalDown[] = []
    const view = await watch(shadow, 0, frame => original.push(frame))
    const start = capture(shell)
    view.input({ type: 'text', text: '!' })
    await start(/\x1b\[HA/)
    await shadow.drain()
    const attached: TerminalDown[] = []
    await watch(shadow, 0, frame => attached.push(frame))
    view.input({ type: 'text', text: '!' })
    await until(() => body(attached).endsWith('B'))
    for (const frames of [original, attached]) {
      const mirror = new headless.Terminal({ cols: 100, rows: 24, allowProposedApi: true })
      await new Promise<void>(resolve => mirror.write(body(frames), resolve))
      const row = mirror.buffer.active.getLine(0)!
      assert.equal(row.translateToString(true), 'AB')
      if (name === 'CSI') assert.equal(row.getCell(1)!.getFgColor(), 1)
      assert.equal(mirror.buffer.active.cursorX, shadow.emulator.buffer.active.cursorX)
      mirror.dispose()
    }
  })
}

test('慢整屏只收一张，普通输出超时但未漏时继续增量', async (t) => {
  const { shadow } = await screen(t, twoParts)
  const received: TerminalDown[] = []
  const slow = await watch(shadow, 620, frame => received.push(frame))
  await delay(1300)
  assert.equal(received.filter(frame => frame.type === 'screen').length, 1)
  slow.input({ type: 'text', text: '!' })
  await until(() => body(received).includes('ONE'))
  await delay(750)
  slow.input({ type: 'text', text: '!' })
  await until(() => body(received).includes('TWO'))
  assert.deepEqual(received.filter(frame => frame.type !== 'size').map(frame => frame.type), ['screen', 'output', 'output'])
})

for (const stage of ['初始', '输出', '尺寸', '清屏', '回执'] as const) {
  test(`${stage}发送失败只断一个窗口，另外两个继续`, async (t) => {
    const { shadow, open } = await screen(t, twoParts)
    const other = open('another')
    const independent = capture(other)
    let fail = stage === '初始'
    let failures = 0
    let first = -1
    const a = await shadow.attach((frame) => {
      if (frame.type === 'screen') first = frame.sequence
      if (fail) {
        failures++
        throw new Error('send failed')
      }
    })
    if (stage !== '回执') a.input({ type: 'processed', sequence: first })
    const frames: TerminalDown[] = []
    const b = await shadow.attach(frame => frames.push(frame))
    const baseline = frames[0]!
    assert.equal(baseline.type, 'screen')
    b.input({ type: 'processed', sequence: baseline.sequence })
    fail = true
    if (stage === '尺寸') b.input({ type: 'enter' })
    if (stage === '清屏') b.input({ type: 'clear' })
    await shadow.drain()
    const latest = frames.filter(frame => frame.type === 'screen').at(-1)!
    b.input({ type: 'processed', sequence: latest.sequence })
    b.input({ type: 'text', text: '!' })
    await until(() => body(frames).includes('ONE'), 1200)
    if (stage === '回执') a.input({ type: 'processed', sequence: first })
    b.input({ type: 'text', text: '!' })
    await until(() => body(frames).includes('TWO'), 1200)
    const output = frames.filter(frame => frame.type === 'output').map(frame => frame.text).join('')
    assert.equal(output, 'ONETWO')
    assert.equal(failures, 1)
    other.terminal.write('print STILL-$?\r')
    await independent(/STILL-0/)
    const third: TerminalDown[] = []
    await shadow.attach(frame => third.push(frame))
    assert.ok(body(third).includes('ONETWO'))
  })
}

test('刷新后第一个报尺寸的窗口直接生效', async (t) => {
  const { shadow, shell } = await screen(t, twoParts)
  const a = await watch(shadow, 0, () => {})
  a.input({ type: 'enter' })
  a.close()
  const b = await watch(shadow, 0, () => {})
  b.input({ type: 'size', cols: 150, rows: 40 })
  assert.deepEqual([shell.terminal.cols, shell.terminal.rows], [150, 40])
})

test('停过的窗口漏了尺寸变化，回音后收到整屏和最新归属', async (t) => {
  const { shadow } = await screen(t, twoParts)
  const frames: TerminalDown[] = []
  const a = await shadow.attach(frame => frames.push(frame))
  const first = frames[0]!
  assert.equal(first.type, 'screen')
  a.input({ type: 'processed', sequence: first.sequence })
  a.input({ type: 'enter' })
  const b = await watch(shadow, 0, () => {})
  b.input({ type: 'text', text: '!' })
  const last = await until(() => frames.find(frame => frame.type === 'output'))
  await delay(600)
  b.input({ type: 'size', cols: 70, rows: 18 })
  b.input({ type: 'enter' })
  await shadow.drain()
  a.input({ type: 'processed', sequence: last.sequence })
  await shadow.drain()
  assert.equal(frames.at(-2)?.type, 'screen')
  assert.deepEqual(frames.at(-1), { type: 'size', cols: 70, rows: 18, mine: false })
})

test('等整屏时积满窗口就丢缓存，不等半秒；回执后只补一次', () => {
  const size = { cols: 100, rows: 24 }
  for (const bytes of [windowBytes - 1, windowBytes]) {
    const events: string[] = []
    const watcher = new Watcher(size, frame => events.push(frame.type), () => {}, () => events.push('补整屏'))
    try {
      watcher.screen(() => ({ ...size, type: 'screen', sequence: 1, text: '' }), false)
      watcher.publish({ type: 'output', sequence: 2, text: 'x'.repeat(bytes) }, bytes)
      assert.equal(watcher.bytes, 0)
      assert.deepEqual(events, ['screen', 'size'])
      // No timer can have fired between filling the window and acknowledging the snapshot.
      watcher.processed(1)
      watcher.processed(1)
      assert.deepEqual(events, ['screen', 'size', bytes === windowBytes ? '补整屏' : 'output'])
    } finally {
      watcher.close()
    }
  }
})

test('等整屏时积满窗口就丢缓存，快窗口收到全部输出，慢窗口回执后只补一次', { timeout: 15_000 }, async (t) => {
  const { shadow } = await screen(t, 'print "x" x 1048576,"DONE"; sysread STDIN,my $end,1;')
  const frames: TerminalDown[] = []
  const slow = await shadow.attach(frame => frames.push(frame))
  const first = frames[0]!
  assert.equal(first.type, 'screen')
  const done = Promise.withResolvers<void>()
  let output = ''
  const fast = await watch(shadow, 0, (frame) => {
    if (frame.type !== 'output') return
    output += frame.text
    if (output.endsWith('DONE')) done.resolve()
  })
  fast.input({ type: 'text', text: '!' })
  await done.promise
  assert.equal(output, 'x'.repeat(1048576) + 'DONE')
  assert.deepEqual(frames.map(frame => frame.type), ['screen', 'size'])
  slow.input({ type: 'processed', sequence: first.sequence })
  await shadow.drain()
  assert.deepEqual(frames.map(frame => frame.type), ['screen', 'size', 'screen', 'size'])
  const newest = frames[2]!
  assert.ok(newest.type === 'screen' && newest.text.includes('DONE'))
})

test('异步发送拒绝也只断失败的一端，断开的输入失效', async (t) => {
  const { shadow } = await screen(t, `
    print "ONE";sysread STDIN,my $key,1; print $key eq 'b' ? "TWO" : "WRONG";sysread STDIN,my $end,1;
  `)
  let initial = -1
  let failures = 0
  const a = await shadow.attach((frame) => {
    if (frame.type === 'screen') initial = frame.sequence
    if (frame.type !== 'output') return
    failures++
    return Promise.reject(new Error('send rejected'))
  })
  a.input({ type: 'processed', sequence: initial })
  const frames: TerminalDown[] = []
  const b = await watch(shadow, 0, frame => frames.push(frame))
  b.input({ type: 'text', text: '!' })
  await until(() => body(frames).includes('ONE'))
  a.input({ type: 'text', text: 'a' })
  b.input({ type: 'text', text: 'b' })
  await until(() => frames.filter(frame => frame.type === 'output').length >= 2)
  assert.equal(failures, 1)
  assert.equal(frames.filter(frame => frame.type === 'output').map(frame => frame.text).join(''), 'ONETWO')
  const third: TerminalDown[] = []
  await shadow.attach(frame => third.push(frame))
  assert.ok(body(third).includes('ONETWO'))
})
