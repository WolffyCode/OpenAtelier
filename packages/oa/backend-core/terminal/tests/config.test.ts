import assert from 'node:assert/strict'
import test from 'node:test'
import { Shadow } from '../src/host/screen.ts'
import { capture, setup } from './helpers.ts'
import { palette, screen, watch } from './screen-helpers.ts'

test('创建时指定历史行数和首行，提示在 shell 输出之前', async (t) => {
  const app = await setup()
  const shell = app.open('notice')
  const shadow = new Shadow(shell.terminal, palette, 47, '终端进程意外退出，原来的程序没了')
  t.after(async () => {
    await shadow.dispose()
    await app.dispose()
  })
  await capture(shell)(/READY>/)
  await shadow.drain()
  assert.equal(shadow.emulator.options.scrollback, 47)
  const buffer = shadow.emulator.buffer.active
  assert.equal(buffer.getLine(0)!.translateToString(true), '终端进程意外退出，原来的程序没了')
  assert.ok(buffer.cursorY > 0)
})

test('换配色后查询用新底色，程序指定过的颜色仍优先', async (t) => {
  const { shadow, shell } = await screen(t, `
    use IO::Select;
    print "\\e]10;#112233\\a\\e]10;?;?\\a";
    my $in = IO::Select->new(\\*STDIN);my $data = '';
    while ($in->can_read(0.15)) {sysread STDIN,my $chunk,1024; $data .= $chunk;}
    print "REPLY=",unpack('H*',$data),";";
  `)
  const view = await watch(shadow, 0, () => {})
  shadow.setPalette({ ...palette, foreground: '#ffffff', background: '#456789' })
  const received = capture(shell)
  view.input({ type: 'text', text: '!' })
  const result = await received(/REPLY=([a-f0-9]+);/)
  assert.equal(Buffer.from(result[1]!, 'hex').toString(), '\x1b]10;rgb:1111/2222/3333\x1b\\\x1b]11;rgb:4545/6767/8989\x1b\\')
})
