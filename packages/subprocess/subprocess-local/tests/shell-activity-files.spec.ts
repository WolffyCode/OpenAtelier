/** Private activity records reject stale input evidence and incomplete observations. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { SubprocessTerminalSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { prepareShellActivity, ShellActivity } from '../src/shell-activity.ts'

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, writeFileSync: vi.fn(fs.writeFileSync) }
})
const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); vi.mocked(writeFileSync).mockReset() })
const spec: SubprocessTerminalSpawnSpec = { argv: ['/bin/zsh', '-i'], cwd: '/', rows: 24, cols: 80, terminalType: 'xterm-256color', graceMs: 100, shellActivity: true }

it('accepts only fresh complete records from the original shell and advances revisions on input', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-activity-record-'))
  cleanups.push(() => { rmSync(directory, { recursive: true, force: true }) })
  const activity = new ShellActivity(directory, [], {})
  expect(activity.inspect(123).state).toBe('unknown')
  const state = join(directory, 'state')
  writeFileSync(state, '123:1:idle\n')
  const idle = activity.inspect(123)
  expect(idle.state).toBe('idle')
  expect(activity.inspect(123)).toEqual(idle)
  activity.invalidate()
  expect(activity.inspect(123)).toEqual({ state: 'unknown', revision: idle.revision + 1, editingCommand: false })
  writeFileSync(state, '123:2:busy')
  expect(activity.inspect(123).state).toBe('busy')
  writeFileSync(state, '999:2:idle\n')
  expect(activity.inspect(123).state).toBe('unknown')
  writeFileSync(state, '123:3:id')
  expect(activity.inspect(123).state).toBe('unknown')
  activity.dispose()
  expect(activity.inspect(123).state).toBe('unknown')
})

it('tells of a command line while it is typed, and after a key that may have left it only from the next prompt on', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-activity-line-'))
  cleanups.push(() => { rmSync(directory, { recursive: true, force: true }) })
  const activity = new ShellActivity(directory, [], {})
  const state = join(directory, 'state')
  let sequence = 0
  const prompt = (): void => { writeFileSync(state, `123:${++sequence}:${sequence % 2 === 0 ? 'unknown' : 'idle'}\n`) }
  for (const key of ['\r', '\n', 'ls\r', '\x03', '\x04', '\x07', '\x0f', '\x16', '\x18', '\x1a', '\x1c', undefined]) {
    prompt()
    // Letters, erasing, arrows and a paste of one line stay in it.
    for (const input of ['ls ', '\x7f', '\x15', '\t', '\x1b[D', '\x1b[200~/tmp/a b\x1b[201~']) {
      activity.invalidate(input)
      expect(activity.inspect(123)).toMatchObject({ state: 'unknown', editingCommand: true })
    }
    activity.invalidate(key)
    expect(activity.inspect(123).editingCommand).toBe(false)
    activity.invalidate('x')
    expect(activity.inspect(123).editingCommand).toBe(false)
    writeFileSync(state, `123:${++sequence}:busy`)
    expect(activity.inspect(123).editingCommand).toBe(false)
  }
})

it('leaves unsupported executables, platforms, and custom launch arguments untouched', () => {
  expect(prepareShellActivity({ ...spec, argv: ['/bin/fish', '-i'] }, {}, 'darwin')).toBeUndefined()
  expect(prepareShellActivity({ ...spec, argv: ['/bin/zsh', '-l'] }, {}, 'darwin')).toBeUndefined()
  expect(prepareShellActivity({ ...spec, argv: ['/bin/zsh', '-l', '-i'] }, {}, 'darwin')).toBeUndefined()
  expect(prepareShellActivity({ ...spec, shellActivity: false }, {}, 'darwin')).toBeUndefined()
  expect(prepareShellActivity(spec, {}, 'win32')).toBeUndefined()
})

it('supports an unset original ZDOTDIR and removes private files on disposal', () => {
  const activity = prepareShellActivity(spec, {}, 'darwin')!
  cleanups.push(() => { activity.dispose() })
  expect(activity.env.ZDOTDIR).toBeDefined()
  expect(existsSync(activity.env.ZDOTDIR!)).toBe(true)
  activity.dispose()
  expect(existsSync(activity.env.ZDOTDIR!)).toBe(false)
})

it('restores a quoted original ZDOTDIR before sourcing user startup files', () => {
  const env = Object.freeze({ ZDOTDIR: "/shell config/user's $settings", OTHER: 'preserved' })
  const activity = prepareShellActivity(spec, env, 'linux')!
  cleanups.push(() => { activity.dispose() })
  const directory = activity.env.ZDOTDIR!
  expect(directory).not.toBe(env.ZDOTDIR)
  expect(activity.env).toEqual({ ...env, ZDOTDIR: directory })
  expect(activity.argv).toEqual(spec.argv)
  expect(readFileSync(join(directory, '.zshenv'), 'utf8').split('\n').slice(0, 2)).toEqual([
    "ZDOTDIR='/shell config/user'\\''s $settings'",
    '[[ ! -r ${ZDOTDIR:-$HOME}/.zshenv ]] || builtin source "${ZDOTDIR:-$HOME}/.zshenv"',
  ])
  activity.dispose()
  expect(existsSync(directory)).toBe(false)
})

it('removes the allocated private directory when writing its startup file fails', () => {
  let directory: string | undefined
  vi.mocked(writeFileSync).mockImplementationOnce((path) => {
    directory = dirname(String(path))
    throw new Error('disk unavailable')
  })
  expect(() => prepareShellActivity(spec, {}, 'darwin')).toThrow('disk unavailable')
  expect(directory).toBeDefined()
  expect(existsSync(directory!)).toBe(false)
})
