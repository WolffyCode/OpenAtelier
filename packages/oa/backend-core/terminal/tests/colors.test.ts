import assert from 'node:assert/strict'
import test from 'node:test'
import { capture } from './helpers.ts'
import { screen, watch } from './screen-helpers.ts'

function osc(...values: string[]) { return values.map(value => `\x1b]${value}\x1b\\`).join('') }

test('改色与查询混在一起逐项生效，重接和清屏保留改色，还原后只留重置', async (t) => {
  const { shell, shadow } = await screen(t, `
    use IO::Select;
    my $in = IO::Select->new(\\*STDIN);
    sub query {
      my $data = '';
      while ($in->can_read(0.15)) {sysread STDIN,my $chunk,2048; $data .= $chunk;}
      print "ANSWER=",unpack('H*',$data),";";
    }
    print "\\e]4;1;#123456;1;?;200;rgb:ab/cd/ef;200;?\\a";
    print "\\e]10;#112233;#445566;#778899\\a\\e]10;?;?;?\\a";
    query();
    sysread STDIN, my $next, 1;
    print "\\e]104;1;200\\a\\e]110\\a\\e]111\\a\\e]112\\a";
    print "\\e]4;1;?;200;?\\a\\e]10;?;?;?\\a";
    query();
    sysread STDIN, my $wait, 1;
  `)
  const reset = osc('104;', '110;', '111;', '112;')
  const changed = reset + osc('4;1;#123456', '4;200;#abcdef', '10;#112233', '11;#445566', '12;#778899')
  const frames: string[] = []
  const attach = () => watch(shadow, 0, (frame) => { if (frame.type === 'screen') frames.push(frame.text) })
  async function check(expected: string) {
    const view = await attach()
    const output = capture(shell)
    view.input({ type: 'text', text: '!' })
    const result = await output(/ANSWER=([a-f0-9]+);/)
    assert.equal(Buffer.from(result[1]!, 'hex').toString(), expected)
    view.close()
  }
  await attach()
  await check(osc('4;1;rgb:1212/3434/5656', '4;200;rgb:abab/cdcd/efef', '10;rgb:1111/2222/3333',
    '11;rgb:4444/5555/6666', '12;rgb:7777/8888/9999'))
  const next = await attach()
  assert.ok(frames.at(-1)!.startsWith(changed))
  next.input({ type: 'clear' })
  await shadow.drain()
  assert.ok(frames.at(-1)!.startsWith(changed))
  await check(osc('4;1;rgb:dcdc/3232/2f2f', '4;200;rgb:ffff/0000/d7d7', '10;rgb:8383/9494/9696',
    '11;rgb:0000/2b2b/3636', '12;rgb:8383/9494/9696'))
  await attach()
  const restored = frames.at(-1)!
  assert.ok(restored.startsWith(reset))
  assert.ok(!restored.slice(reset.length).includes('\x1b]'))
})

test('同步输出超过窗口仍按解析进度推进，不等同步结束才回执', async (t) => {
  const { shadow } = await screen(t, 'print "\\e[?2026h", "x" x 1048576, "\\e[?2026l"; sysread STDIN,my $wait,1;')
  const finished = Promise.withResolvers<void>()
  let data = ''
  let screens = 0
  const view = await watch(shadow, 16, (frame) => {
    if (frame.type === 'screen') screens++
    if (frame.type !== 'output') return
    data += frame.text
    if (data.endsWith('\x1b[?2026l')) finished.resolve()
  })
  view.input({ type: 'text', text: '!' })
  const timer = setTimeout(() => finished.reject(new Error('没有收到同步结束指令')), 3000)
  try { await finished.promise } finally { clearTimeout(timer) }
  assert.equal(screens, 1)
  assert.ok(data === '\x1b[?2026h' + 'x'.repeat(1048576) + '\x1b[?2026l')
})
