import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import headless from '@xterm/headless'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { capture, until } from './helpers.ts'
import { screen, watch } from './screen-helpers.ts'

test('原样写入 256 个字节，前后文字不乱，非法字符和超长粘贴整条拒绝', async (t) => {
  const { shell, shadow } = await screen(t, `
    my $data = '';
    while (length($data) < 262) {sysread STDIN, my $chunk, 262 - length($data); $data .= $chunk;}
    print "RESULT=",unpack('H*',$data),";";
  `)
  const output = capture(shell)
  const a = await watch(shadow, 0, () => {})
  const b = await watch(shadow, 0, () => {})
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
  a.input({ type: 'text', text: '!abc' })
  assert.throws(() => b.input({ type: 'bytes', bytes: 'x\u0100' }), /无效/)
  assert.throws(() => a.input({ type: 'text', text: '汉'.repeat(3 * 1024 * 1024) }), /内容太大/)
  b.input({ type: 'bytes', bytes: bytes.toString('latin1') })
  a.input({ type: 'text', text: 'END' })
  const result = await output(/RESULT=([a-f0-9]+);/)
  assert.deepEqual(Buffer.from(result[1]!, 'hex'), Buffer.concat([Buffer.from('abc'), bytes, Buffer.from('END')]))
})

test('两个窗口时程序查询状态、光标和底色只收到一份答复', async (t) => {
  const { shell, shadow } = await screen(t, `
    use IO::Select;
    my $in = IO::Select->new(\\*STDIN);
    print "\\e[5n\\e[6n\\e]11;?\\a";
    my $data = '';
    while ($in->can_read(0.2)) {sysread STDIN,my $chunk,1024; $data .= $chunk;}
    print "RESULT=",unpack('H*',$data),";";
  `)
  const output = capture(shell)
  const view = await watch(shadow, 0, () => {})
  await watch(shadow, 0, () => {})
  view.input({ type: 'text', text: '!' })
  const answer = await output(/RESULT=([a-f0-9]*);/)
  assert.equal(Buffer.from(answer[1]!, 'hex').toString(), '\x1b[0n\x1b[1;8R\x1b]11;rgb:0000/2b2b/3636\x1b\\')
})

test('最后点进来的决定尺寸；清屏同步两边，旧连接不能再控制', async (t) => {
  const { shell, shadow } = await screen(t, 'print "OLD-LINE\\r\\nNEXT"; sysread STDIN,my $wait,1;')
  const first: TerminalDown[] = []
  const second: TerminalDown[] = []
  const a = await watch(shadow, 0, frame => first.push(frame))
  const b = await watch(shadow, 0, frame => second.push(frame))
  a.input({ type: 'size', cols: 90, rows: 21 })
  a.input({ type: 'enter' })
  b.input({ type: 'size', cols: 88, rows: 20 })
  assert.equal(shell.terminal.cols, 90)
  b.input({ type: 'enter' })
  assert.equal(shell.terminal.cols, 88)
  b.input({ type: 'text', text: '!' })
  await until(() => first.some(frame => frame.type === 'output' && frame.text.includes('OLD-LINE')))
  assert.deepEqual(first.filter(frame => frame.type === 'size').at(-1), { type: 'size', cols: 88, rows: 20, mine: false })
  assert.deepEqual(second.filter(frame => frame.type === 'size').at(-1), { type: 'size', cols: 88, rows: 20, mine: true })
  a.input({ type: 'clear' })
  await shadow.drain()
  for (const frames of [first, second]) {
    const last = frames.filter(frame => frame.type === 'screen').at(-1)!
    assert.ok(last.type === 'screen' && !last.text.includes('OLD-LINE'))
  }
  assert.deepEqual(first.at(-2), second.at(-2))
  a.close()
  a.input({ type: 'enter' })
  assert.equal(shell.terminal.cols, 88)
})

test('整屏等待回音，冻结五秒后只补一张最新整屏，历史与当前画面逐行相同', async (t) => {
  const { shadow } = await screen(t, `
    for(1..30000){print sprintf("%05d ",$_), "x" x 84,"\\r\\n"}
    print "COMPLETE";
    sysread STDIN,my $wait,1;
  `)
  const frozen: TerminalDown[] = []
  const view = await shadow.attach(frame => frozen.push(frame))
  let fast = ''
  const other = await watch(shadow, 0, (frame) => {
    if (frame.type === 'output') fast = (fast + frame.text).slice(-16)
  })
  const first = frozen[0]!
  assert.equal(first.type, 'screen')
  view.input({ type: 'processed', sequence: first.sequence })
  const start = Date.now()
  other.input({ type: 'text', text: '!' })
  await until(() => fast.includes('COMPLETE'))
  assert.ok(Date.now() - start >= 450)
  await delay(Math.max(0, 5000 - (Date.now() - start)))
  const last = frozen.filter(frame => frame.type === 'output').at(-1)!
  assert.equal(frozen.filter(frame => frame.type === 'screen').length, 1)
  view.input({ type: 'processed', sequence: last.sequence })
  await shadow.drain()
  assert.equal(frozen.filter(frame => frame.type === 'screen').length, 2)
  const newest = frozen.at(-2)!
  assert.equal(newest.type, 'screen')
  assert.ok(newest.sequence > first.sequence)
  assert.ok(Buffer.byteLength(newest.text) > 512 * 1024)
  const mirror = new headless.Terminal({ allowProposedApi: true, cols: newest.cols, rows: newest.rows, scrollback: 10_000 })
  await new Promise<void>(resolve => mirror.write(newest.text, resolve))
  const actual = mirror.buffer.active
  const expected = shadow.emulator.buffer.active
  assert.equal(actual.length, 10_024)
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++) {
    const number = 19_978 + i
    const source = number === 30_001 ? 'COMPLETE' : `${number} ${'x'.repeat(84)}`
    assert.equal(expected.getLine(i)!.translateToString(true), source, `影子屏第 ${number} 行`)
    assert.equal(actual.getLine(i)!.translateToString(true), source, `恢复端第 ${number} 行`)
    assert.equal(actual.getLine(i)!.translateToString(), expected.getLine(i)!.translateToString())
  }
  assert.equal(actual.getLine(actual.length - 1)!.translateToString(true), 'COMPLETE')
  mirror.dispose()
  view.input({ type: 'processed', sequence: first.sequence })
  view.input({ type: 'clear' })
  await shadow.drain()
  assert.equal(frozen.filter(frame => frame.type === 'screen').length, 2)
  view.input({ type: 'processed', sequence: newest.sequence })
  await shadow.drain()
  assert.equal(frozen.filter(frame => frame.type === 'screen').length, 3)
})

test('中途接入的整屏和后续输出既不重复也不断档，重接不复用旧画面', async (t) => {
  const { shadow } = await screen(t, `
    print "FIRST-PART";
    sysread STDIN,my $next,1;
    print "SECOND-PART";
    sysread STDIN,my $wait,1;
  `)
  const frames: TerminalDown[] = []
  const first = await watch(shadow, 0, frame => frames.push(frame))
  first.input({ type: 'text', text: '!' })
  await until(() => frames.some(frame => frame.type === 'output' && frame.text.includes('FIRST-PART')))
  const received: TerminalDown[] = []
  const other = await shadow.attach(frame => received.push(frame))
  const baseline = received[0]!
  assert.ok(baseline.type === 'screen' && baseline.text.includes('FIRST-PART'))
  first.input({ type: 'text', text: '!' })
  await until(() => frames.some(frame => frame.type === 'output' && frame.text.includes('SECOND-PART')))
  first.close()
  first.input({ type: 'processed', sequence: baseline.sequence })
  assert.deepEqual(received.map(frame => frame.type), ['screen', 'size'])
  other.input({ type: 'processed', sequence: baseline.sequence })
  assert.deepEqual(received[2], { type: 'output', sequence: baseline.sequence + 1, text: 'SECOND-PART' })
  const final: TerminalDown[] = []
  await shadow.attach(frame => final.push(frame))
  assert.ok(final[0]?.type === 'screen' && final[0].text.includes('FIRST-PARTSECOND-PART'))
})
