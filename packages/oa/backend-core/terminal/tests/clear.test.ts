import assert from 'node:assert/strict'
import test from 'node:test'
import headless from '@xterm/headless'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { capture, setup, until } from './helpers.ts'
import { Shadow } from '../src/host/screen.ts'
import { palette, screen, watch } from './screen-helpers.ts'

function check(terminal: headless.Terminal, expected: string, column: number) {
  const buffer = terminal.buffer.active
  assert.equal(buffer.baseY, 0)
  assert.equal(buffer.cursorX, column)
  assert.equal(buffer.cursorY, 0)
  const core = Reflect.get(terminal, '_core')
  assert.deepEqual([core.buffer.scrollTop, core.buffer.scrollBottom], [0, terminal.rows - 1])
  if (terminal.rows > 1) assert.ok(buffer.getLine(1)!.getCell(0)!.isBgDefault())
  for (let i = 0; i < buffer.length; i++) assert.equal(buffer.getLine(i)!.translateToString(true), i === 0 ? expected : '')
}

for (const [name, output, kept, column] of [
  ['光标返回首行', 'OLD1\r\nOLD2\x1b[H', 'OLD1', 0],
  ['光标在末行', 'OLD1\r\nOLD2', 'OLD2', 4],
  ['有历史', 'OLD\r\n'.repeat(45) + 'PROMPT> ', 'PROMPT> ', 8],
  ['两行提示符', 'OLD\r\n~/project\r\n> abc', '> abc', 5],
  ['命令折行', 'OLD\r\n$ ' + 'y'.repeat(110), 'y'.repeat(12), 12],
  ['背景色', 'OLD\r\n$ \x1b[41mabc', '$ abc', 5],
  ['原点模式', 'OLD\r\nb\r\nc\x1b[2;5r\x1b[?6h\x1b[2;3H', 'c', 2],
  ['全屏', 'OLD\x1b[?1049h\x1b[HTOP\r\nMID\x1b[8;1HBAR\x1b[2;4H', 'MID', 3],
  ['一行高', 'OLD\r\n> abc', '> abc', 5],
] as const) {
  test(`清屏和历史：${name}，三处只留光标行，继续输入位置不变`, async (t) => {
    const hex = Buffer.from(output).toString('hex')
    const { shadow } = await screen(t, `
      print "\\e[2J\\e[H",pack('H*','${hex}');sysread STDIN,my $next,1;
      print "FRESH";sysread STDIN,my $end,1;
    `)
    async function view() {
      const mirror = new headless.Terminal({ ...shadow.size, allowProposedApi: true })
      t.after(() => mirror.dispose())
      let chain = Promise.resolve()
      const frames: TerminalDown[] = []
      const input = await watch(shadow, 0, (frame) => {
        frames.push(frame)
        if (frame.type === 'size') { mirror.resize(frame.cols, frame.rows); return }
        chain = chain.then(() => new Promise<void>((resolve) => {
          if (frame.type === 'screen') mirror.reset()
          mirror.write(frame.text, resolve)
        }))
      })
      return { mirror, frames, input, drain: () => chain }
    }
    const a = await view()
    if (name === '一行高') a.input.input({ type: 'size', cols: 100, rows: 1 })
    a.input.input({ type: 'text', text: '!' })
    await until(() => a.frames.some(frame => frame.type === 'output' && frame.text.includes('OLD')))
    await a.drain()
    if (name === '有历史') assert.equal(a.mirror.buffer.active.baseY, 22)
    a.input.input({ type: 'clear' })
    await shadow.drain()
    const b = await view()
    await Promise.all([a.drain(), b.drain()])
    const screens = [a.mirror, shadow.emulator, b.mirror]
    for (const terminal of screens) check(terminal, kept, column)
    b.input.input({ type: 'text', text: '!' })
    for (const peer of [a, b]) {
      await until(() => peer.frames.some(frame => frame.type === 'output' && frame.text.includes('FRESH')))
      await peer.drain()
    }
    for (const terminal of screens) check(terminal, kept.slice(0, column).padEnd(column) + 'FRESH', column + 5)
  })
}

test('真实 zsh 打到一半清屏后接着输入，不换行不覆盖', async (t) => {
  const app = await setup()
  const shell = app.open('typing')
  const shadow = new Shadow(shell.terminal, palette, 10_000, null)
  t.after(async () => { await shadow.dispose(); await app.dispose() })
  await capture(shell)(/READY>/)
  const view = await watch(shadow, 0, () => {})
  const text = () => {
    const buffer = shadow.emulator.buffer.active
    return buffer.getLine(buffer.baseY + buffer.cursorY)!.translateToString(true)
  }
  view.input({ type: 'text', text: 'print PART' })
  await until(() => text() === 'READY> print PART')
  view.input({ type: 'clear' })
  await shadow.drain()
  check(shadow.emulator, 'READY> print PART', 17)
  view.input({ type: 'text', text: 'IAL' })
  await until(() => text() === 'READY> print PARTIAL')
  const result = capture(shell)
  view.input({ type: 'text', text: '\r' })
  await result(/\r\nPARTIAL\r\n/)
})
