import assert from 'node:assert/strict'
import test from 'node:test'
import headless from '@xterm/headless'
import type { TerminalDown } from '../src/protocol.ts'
import { until } from './helpers.ts'
import { screen, watch } from './screen-helpers.ts'

function check(terminal: headless.Terminal, expected: string) {
  const buffer = terminal.buffer.active
  assert.equal(buffer.baseY, 0)
  assert.equal(buffer.cursorX, expected.length)
  assert.equal(buffer.cursorY, 0)
  for (let i = 0; i < buffer.length; i++) assert.equal(buffer.getLine(i)!.translateToString(true), i === 0 ? expected : '')
}

for (const [name, output] of [
  ['光标返回首行', 'OLD1\r\nOLD2\x1b[H'],
  ['光标在末行', 'OLD1\r\nOLD2'],
  ['有历史', 'OLD\r\n'.repeat(45) + 'PROMPT> '],
] as const) {
  test(`清屏和历史：${name}，三处均无旧字，下一段只出现一次`, async (t) => {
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
        if (frame.type === 'size') return
        chain = chain.then(() => new Promise<void>((resolve) => {
          if (frame.type === 'screen') mirror.reset()
          mirror.write(frame.text, resolve)
        }))
      })
      return { mirror, frames, input, drain: () => chain }
    }
    const a = await view()
    a.input.input({ type: 'text', text: '!' })
    await until(() => a.frames.some(frame => frame.type === 'output' && frame.text.includes('OLD')))
    await a.drain()
    if (name === '有历史') assert.equal(a.mirror.buffer.active.baseY, 22)
    a.input.input({ type: 'clear' })
    await shadow.drain()
    const b = await view()
    await Promise.all([a.drain(), b.drain()])
    const screens = [a.mirror, shadow.emulator, b.mirror]
    for (const terminal of screens) check(terminal, '')
    b.input.input({ type: 'text', text: '!' })
    for (const peer of [a, b]) {
      await until(() => peer.frames.some(frame => frame.type === 'output' && frame.text.includes('FRESH')))
      await peer.drain()
    }
    for (const terminal of screens) check(terminal, 'FRESH')
  })
}
