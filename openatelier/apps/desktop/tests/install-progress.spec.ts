import { EventEmitter } from 'node:events'
import { fstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { startPanel } from '../src/install-progress.ts'
import { panelScript } from '../src/panel-script.ts'

const spawn = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn }))
const roots: string[] = []
afterEach(() => {
  vi.clearAllMocks()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'update-progress-'))
  roots.push(home)
  return { home, profile: join(home, 'profile'), bundle: join(home, 'Sample "Quoted".app'), uid: 501, version: '0.1.0' }
}

it('passes data separately to a detached system process with file descriptors only', () => {
  const app = fixture()
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
  spawn.mockReturnValueOnce(child)
  startPanel(app, 'test', undefined, 100)
  expect(child.unref).toHaveBeenCalledOnce()
  const [executable, args, options] = spawn.mock.calls[0]!
  expect(executable).toBe('/usr/bin/osascript')
  expect(args.slice(0, 4)).toEqual(['-l', 'JavaScript', '-e', panelScript])
  expect(JSON.parse(args[4])).toMatchObject({ attempt: 'test', bundle: app.bundle, expires: 100 })
  expect(options).toEqual({ cwd: '/', env: { PATH: '/usr/bin:/bin' }, detached: true, stdio: [expect.any(Number), expect.any(Number), 'ignore'] })
  expect(options.stdio[0]).not.toBe(options.stdio[1])
  for (const fd of options.stdio.slice(0, 2)) expect(() => fstatSync(fd)).toThrow()
  child.emit('error', new Error('unavailable'))
  expect(JSON.parse(readFileSync(join(app.profile, 'logs/update.jsonl'), 'utf8')).event).toBe('progress-unavailable')
})

it('failure to start feedback cannot cancel a native quit', () => {
  const app = fixture()
  spawn.mockImplementationOnce(() => { throw new Error('unavailable') })
  startPanel(app, 'test', undefined, 100)
  expect(JSON.parse(readFileSync(join(app.profile, 'logs/update.jsonl'), 'utf8')).event).toBe('progress-unavailable')
})
