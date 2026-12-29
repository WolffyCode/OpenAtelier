import assert from 'node:assert/strict'
import test from 'node:test'
import headless from '@xterm/headless'
import { capture } from './helpers.ts'
import { screen, watch } from './screen-helpers.ts'

function state(terminal: headless.Terminal) {
  const core = Reflect.get(terminal, '_core')
  const modes = core.coreService.decPrivateModes
  const buffer = terminal.buffer.active
  return {
    hidden: core.coreService.isCursorHidden, style: modes.cursorStyle, blink: modes.cursorBlink,
    mouse: core.coreMouseService.activeEncoding, protocol: core.coreMouseService.activeProtocol,
    origin: terminal.modes.originMode, range: [core.buffer.scrollTop, core.buffer.scrollBottom],
    position: [buffer.cursorX, buffer.cursorY],
  }
}

const cases = {
  退出全屏: 'shell\r\n\x1b[?1049h\x1b[1;4rfull\x1b[?1049l$ ',
  进入全屏: '\x1b[2;10r\x1b[5;3Habc\x1b[?1049hFULL',
  软重置: '\x1b[?25l\x1b[5 q\x1b[3;9r\x1b[!pX',
  硬重置: '\x1b[?25l\x1b[2 q\x1b[3;9r\x1b[?1006h\x1bcX',
  仅原点模式: 'abc\x1b[?6h\x1b[5;4HX',
  原点与滚动范围: '\x1b[3;9r\x1b[?6h\x1b[2;4HX',
  像素鼠标: '\x1b[?25l\x1b[?1002h\x1b[?1016h\x1b[4 q',
  还原鼠标: '\x1b[?1000h\x1b[?1006h\x1b[?1006l',
}

for (const [name, bytes] of Object.entries(cases)) {
  test(`以 xterm 6.0.0 当前屏幕为准：${name}`, async (t) => {
    const data = Buffer.from(bytes).toString('hex')
    const { shadow, shell } = await screen(t, `print pack('H*','${data}'),"FIN"; sysread STDIN,my $wait,1;`)
    const sent = capture(shell)
    const view = await watch(shadow, 0, () => {})
    view.input({ type: 'text', text: '!' })
    await sent(/FIN/)
    await shadow.drain()
    let snapshot = ''
    await shadow.attach((frame) => { if (frame.type === 'screen') snapshot = frame.text })
    const mirror = new headless.Terminal({ ...shadow.size, allowProposedApi: true })
    await new Promise<void>(resolve => mirror.write(snapshot, resolve))
    assert.deepEqual(state(mirror), state(shadow.emulator))
    if (name === '退出全屏') {
      const lines = '\r\n1\r\n2\r\n3\r\n4\r\n5\r\n$ '
      for (const terminal of [shadow.emulator, mirror]) await new Promise<void>(resolve => terminal.write(lines, resolve))
      for (let i = 0; i < 8; i++) {
        assert.equal(mirror.buffer.active.getLine(i)!.translateToString(), shadow.emulator.buffer.active.getLine(i)!.translateToString())
      }
    }
    mirror.dispose()
  })
}
