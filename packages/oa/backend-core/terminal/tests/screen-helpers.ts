import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Shadow, type Attachment } from '../src/host/screen.ts'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { capture, setup, until } from './helpers.ts'

export const palette = {
  indexed: [
    '#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5',
    '#335e69', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3',
  ],
  background: '#002b36', foreground: '#839496', cursor: '#839496',
}

export async function screen(t: TestContext, program: string) {
  const app = await setup()
  const shell = app.open('screen')
  const shadow = new Shadow(shell.terminal, palette, 10_000, null)
  t.after(async () => {
    try { await shadow.dispose() } finally { await app.dispose() }
  })
  const ready = capture(shell)
  writeFileSync(join(app.home, 'program.pl'), `
    $| = 1;
    print "\\e[2J\\e[H@" . "READY\\x40";
    sysread STDIN, my $start, 1;
    ${program}
  `)
  shell.terminal.write('stty raw -echo; perl program.pl; stty sane\r')
  await ready(/@READY@/)
  await shadow.drain()
  return { ...app, shell, shadow }
}

export async function watch(shadow: Shadow, ackMs: number, read: (frame: TerminalDown) => void) {
  let view: Attachment
  view = await shadow.attach((frame) => {
    read(frame)
    if (frame.type === 'size') return
    setTimeout(() => view.input({ type: 'processed', sequence: frame.sequence }), ackMs)
  })
  return view
}

export async function command(shadow: Shadow, text: string) {
  const view = await watch(shadow, 0, () => {})
  view.input({ type: 'text', text })
  return view
}

export async function fill(shadow: Shadow) {
  const view = await command(shadow, 'print -r -- FILL; perl fill.pl\r')
  await until(() => shadow.emulator.buffer.active.length >= 10_024)
  await until(() => {
    const buffer = shadow.emulator.buffer.active
    return buffer.getLine(buffer.baseY + buffer.cursorY - 1)?.translateToString(true).includes('LAST-LINE')
  })
  await shadow.drain()
  view.close()
}

export function startFill(home: string) {
  writeFileSync(join(home, 'fill.pl'), 'for (1..12000) {print sprintf("%05d ",$_), "x" x 84,"\\n"} print "LAST-LINE\\n"')
}

export async function memory() {
  for (let i = 0; i < 3; i++) {
    global.gc!()
    await delay(50)
  }
  const { rss, heapUsed } = process.memoryUsage()
  return { rss: +(rss / 2 ** 20).toFixed(2), heap: +(heapUsed / 2 ** 20).toFixed(2) }
}
