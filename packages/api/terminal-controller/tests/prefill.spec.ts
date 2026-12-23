/** A line left at a real shell's first prompt: never an answer to a startup question, never cut, never submitted. */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { PeerId, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { directoryPlace } from '@deepseek-ai/dsh-session/directory-place'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalController, type Config } from '../src/index.ts'
import type { DirectoryTerminalCreateRequest, TerminalInput, WebTerminalId } from '../src/types.ts'
import { inputChannel } from './input.ts'

const config: Config = {
  shellCandidates: [], maxTerminals: 2, maxAgentTerminals: 1, maxCols: 200, maxRows: 100, scrollback: 100,
  maxBufferedBytes: 100_000, maxInputBytes: 10_000, disposeGraceMs: 200, unattendedTimeoutMs: 0,
  activityPollIntervalMs: 30_000, cleanupRetryMs: 60_000,
}
const id = 'prefilled' as WebTerminalId
/** Longer than the 1024 characters a terminal keeps of a line nobody reads yet. */
const LONG_TEXT_LENGTH = 3000
/** How long a shell may take to answer on a busy machine. */
const SHELL_TIMEOUT_MS = 8_000
/** Longer than the wait for a prompt. */
const GIVE_UP_TIMEOUT_MS = 20_000
const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllEnvs()
})

/** Start a shell with its own home and startup file, asked to prefill, and a window attached to it. */
async function start(shell: string, startup: string, request: Partial<DirectoryTerminalCreateRequest>) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-prefill-'))
  cleanups.push(() => rm(home, { recursive: true, force: true }))
  for (const file of ['.zshrc', '.bashrc']) await writeFile(join(home, file), startup)
  vi.stubEnv('HOME', home)
  vi.stubEnv('ZDOTDIR', home)
  const ctx = new Context()
  cleanups.push(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(LocalSubprocessRuntime)
  const controller = new TerminalController(ctx, { ...config, shell: { path: shell, name: 'shell', args: ['-i'] } })
  const signal = new AbortController().signal
  await controller.createInDirectory(home, { id, cols: 80, rows: 24, ...request }, signal)
  const input = inputChannel<TerminalInput>()
  const invocation: RemoteInvocation = {
    request: { namespace: 'terminal', method: 'attachInDirectory', args: {} }, service: 'terminalController', signal,
    peer: { id: 'window' as PeerId, ctx, principal: { kind: 'owner' }, interactions: 'answer', signal, dispose: async () => {} },
    uplink: <In>() => input.source as AsyncIterable<In>,
  }
  let screen = ''
  const accepted = new Map<number, () => void>()
  const frames = ctx.extend({ invocation }).terminalController.attachInDirectory(home, id, signal)
  void (async () => {
    for await (const frame of frames) {
      if (frame.type === 'snapshot') screen += frame.screen
      if (frame.type === 'output') screen += frame.data
      if (frame.type === 'ack') accepted.get(frame.sequence)?.()
    }
  })()
  let sequence = 0
  if (request.prefill !== undefined) input.push({ type: 'resize', sequence: ++sequence, cols: 80, rows: 24 })
  const type = (data: string): void => { input.push({ type: 'write', sequence: ++sequence, data, typed: true }) }
  /** Type, and wait until the shell's terminal has it. */
  const typeThrough = (data: string): Promise<void> => new Promise((resolve) => {
    accepted.set(sequence + 1, resolve)
    type(data)
  })
  const written = (name: string): Promise<string> => readFile(join(home, name), 'utf8').catch(() => '')
  return {
    home, type, typeThrough, written, screen: () => screen, insert: (text: string) => controller.insertInDirectory(home, id, text),
    info: () => controller.list(directoryPlace(home))[0],
  }
}

const zsh = '/bin/zsh'
/** A Bash that reports its prompts; the one macOS ships is too old to. */
const bash = ['/opt/homebrew/bin/bash', '/usr/bin/bash', '/bin/bash'].find(path => existsSync(path)
  && !(process.platform === 'darwin' && path === '/bin/bash'))

describe.skipIf(process.platform === 'win32' || !existsSync(zsh))('a prefilled line in Zsh', () => {
  it('waits for a startup question to be answered by the person, then stands at the prompt once', async () => {
    const question = 'read -k1 "answer?Update? [y/N] "\nprint -r -- "$answer" > ~/answer\nPROMPT="READY> "\n'
    const h = await start(zsh, question, { prefill: 'yes ran > ~/ran | head -1' })
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('Update?')
    // Long enough for a line written too early to have answered.
    await new Promise((resolve) => { setTimeout(resolve, 1000) })
    expect(await h.written('answer')).toBe('')
    expect(h.screen()).not.toContain('yes ran')
    h.type('n')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('yes ran')
    expect(await h.written('answer')).toBe('n\n')
    expect(h.screen().split('yes ran')).toHaveLength(2)
    expect(existsSync(join(h.home, 'ran'))).toBe(false)
    expect(h.info()).not.toHaveProperty('unwrittenPrefill')
  })

  it('keeps a long line whole, beside a background job and a trap, and submits it only on Enter', async () => {
    const text = 'x'.repeat(LONG_TEXT_LENGTH)
    const startup = 'sleep 0.4\nsleep 600 &!\ntrap ":" USR1\nPROMPT="READY> "\n'
    const h = await start(zsh, startup, { prefill: `printf %s '${text}' > ~/ran; print DONE` })
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('DONE')
    expect(existsSync(join(h.home, 'ran'))).toBe(false)
    h.type('\r')
    await expect.poll(() => h.written('ran'), { timeout: SHELL_TIMEOUT_MS }).toBe(text)
  })

  it('gives the line up, and says so, when the shell never shows a prompt', async () => {
    const h = await start(zsh, 'read "answer?Name? "\nprint -r -- "$answer" > ~/answer\n', { prefill: 'pwd' })
    await expect.poll(() => h.info()?.unwrittenPrefill, { timeout: GIVE_UP_TIMEOUT_MS }).toBe('pwd')
    h.type('me\r')
    await expect.poll(() => h.written('answer'), { timeout: SHELL_TIMEOUT_MS }).toBe('me\n')
    expect(h.screen()).not.toContain('pwd')
  }, GIVE_UP_TIMEOUT_MS * 2)
})

describe.each([['Zsh', zsh, 'PROMPT="READY> "\n'], ['Bash', bash ?? '', 'PS1="READY> "\n']])('text left in the command line of %s', (_name, shell, startup) => {
  const isHere = process.platform !== 'win32' && existsSync(shell)

  it.skipIf(!isHere)('goes after what was typed, and after text left before it, unsubmitted', async () => {
    const h = await start(shell, startup, {})
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('READY> ')
    h.type('printf "%s|" ')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('printf "%s|" ')
    await expect.poll(() => h.insert('\'a b\' '), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
    expect(await h.insert('/tmp/x ')).toBe('inserted')
    await expect(h.insert('one\ntwo')).rejects.toThrow('one line')
    h.type('> ~/ran')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('~/ran')
    expect(existsSync(join(h.home, 'ran'))).toBe(false)
    h.type('\r')
    await expect.poll(() => h.written('ran'), { timeout: SHELL_TIMEOUT_MS }).toBe('a b|/tmp/x|')
  })

  it.skipIf(!isHere)('is taken twice in a row at an empty prompt, and after a word of a command', async () => {
    const h = await start(shell, startup, {})
    await expect.poll(() => h.insert('/tmp/first '), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
    expect(await h.insert('/tmp/second ')).toBe('inserted')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('/tmp/second')
    await h.typeThrough('\x15ls ')
    expect(await h.insert('/tmp/third ')).toBe('inserted')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('/tmp/third')
  })

  it.skipIf(!isHere)('never reaches a program, not even one that was only just started', async () => {
    const h = await start(shell, startup, {})
    await expect.poll(() => h.insert('cat > ~/heard'), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
    await h.typeThrough('\r')
    // Until the shell has told of the program, and while it runs.
    for (const text of ['/tmp/at-once ', '/tmp/again ']) expect(await h.insert(text)).toBe('not-at-prompt')
    await expect.poll(() => existsSync(join(h.home, 'heard')), { timeout: SHELL_TIMEOUT_MS }).toBe(true)
    expect(await h.insert('/tmp/x ')).toBe('not-at-prompt')
    await h.typeThrough('end\r')
    await h.typeThrough('\x04')
    await expect.poll(() => h.insert('later'), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
    expect(await h.written('heard')).toBe('end\n')
  })

  it.skipIf(!isHere)('waits for a new prompt after the line was interrupted', async () => {
    const h = await start(shell, startup, {})
    await expect.poll(() => h.insert('echo '), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
    await h.typeThrough('\x03')
    await expect.poll(() => h.insert('/tmp/x'), { timeout: SHELL_TIMEOUT_MS }).toBe('inserted')
  })
})

describe.skipIf(process.platform === 'win32' || bash === undefined)('a prefilled line in Bash', () => {
  it('waits for the prompt, stands there once and whole, and is submitted only on Enter', async () => {
    const text = 'x'.repeat(LONG_TEXT_LENGTH)
    const startup = 'read -n1 -p "Update? [y/N] " answer\necho "$answer" > ~/answer\nPS1="\\$(sleep 0.3)READY> "\n'
    const h = await start(bash ?? '', startup, { prefill: `printf %s '${text}' > ~/ran; echo DONE` })
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('Update?')
    h.type('n')
    await expect.poll(h.screen, { timeout: SHELL_TIMEOUT_MS }).toContain('DONE')
    expect(await h.written('answer')).toBe('n\n')
    expect(existsSync(join(h.home, 'ran'))).toBe(false)
    h.type('\r')
    await expect.poll(() => h.written('ran'), { timeout: SHELL_TIMEOUT_MS }).toBe(text)
  })
})
