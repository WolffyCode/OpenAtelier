import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, vi, type TestContext } from 'vitest'
import { Instance } from '../../src/kernel/instance.ts'
import { oaCommands } from '../../src/oa-commands.ts'
import { desktop } from './fixture.ts'

function fixture(context: TestContext) {
  const installation = desktop(context)
  const location = join(installation.root, 'staged', 'command-package')
  const entry = join(location, 'lib/types/bin.js')
  mkdirSync(join(location, 'lib/types'), { recursive: true })
  writeFileSync(entry, '')
  const commands = oaCommands(installation.root, pathToFileURL(join(location, 'package.json')).href)
  const version = 'fixture'
  const started = new Error('reached start')
  const attached = new Error('reached takeover')
  const control = {
    readDaemonInstance: vi.fn(async () => null),
    waitForDaemonReady: vi.fn(async () => { throw attached }),
    startDaemonInstance: vi.fn(async () => { throw started }),
    stopDaemonInstance: vi.fn(),
  }
  const deployment = {
    ...installation, command: process.execPath, executable: 'node' as const, timeoutMs: 1000, control,
    server: { supervisor: join(installation.root, 'app.asar', 'supervisor.js'), version }, client: vi.fn(),
  }
  const instance = new Instance({ ...deployment, commands })
  const bin = join(instance.storage.home, 'oa-bin')
  return { deployment, entry, commands, instance, control, started, attached, bin, signal: new AbortController().signal }
}

test('both names point to the resolved CLI and are present before the first supervisor starts', async (context) => {
  const f = fixture(context)
  expect(f.commands.oa).toEqual(f.commands.paseo)
  expect(f.commands.oa.command).toBe(process.execPath)
  expect(f.commands.oa.args).toEqual([f.entry])
  expect(f.commands.oa.env).toEqual({ OA_DATA_ROOT: f.deployment.root, ELECTRON_RUN_AS_NODE: '1' })
  await expect(f.instance.open(f.signal)).rejects.toBe(f.started)
  for (const name of ['oa', 'paseo']) {
    expect(readFileSync(join(f.bin, name), 'utf8')).toContain(f.entry)
  }
})

test('a new host republishes both aliases before attaching to the running supervisor', async (context) => {
  const f = fixture(context)
  await expect(f.instance.open(f.signal)).rejects.toBe(f.started)
  const launch = { ...f.commands.oa, args: ['new-installation'] }
  const next = new Instance({ ...f.deployment, commands: { oa: launch, paseo: launch } })
  const lock = {
    pid: process.pid, startedAt: new Date().toISOString(), hostname: 'fixture', uid: process.getuid?.() ?? 0, listen: null,
  }
  next.storage.save(lock, f.deployment.server.version)
  vi.spyOn(next, 'running').mockResolvedValue(lock)
  await expect(next.open(f.signal)).rejects.toBe(f.attached)
  expect(f.control.startDaemonInstance).toHaveBeenCalledOnce()
  for (const name of ['oa', 'paseo']) expect(readFileSync(join(f.bin, name), 'utf8')).toContain('new-installation')
})

test('omitting commands leaves the directory alone, but a publication failure stops startup', async (context) => {
  const f = fixture(context)
  await expect(new Instance(f.deployment).open(f.signal)).rejects.toBe(f.started)
  expect(existsSync(f.bin)).toBe(false)
  const unsafe = fixture(context)
  symlinkSync(unsafe.deployment.root, unsafe.bin)
  await expect(unsafe.instance.open(unsafe.signal)).rejects.toThrow('Unsafe command directory')
  const intent = unsafe.instance.storage.owner()
  expect(intent && 'launchingAt' in intent).toBe(true)
  expect(unsafe.control.startDaemonInstance).not.toHaveBeenCalled()
})

test('startup names the missing CLI entry before it can publish either launcher', (context) => {
  const { root } = desktop(context)
  const manifest = pathToFileURL(join(root, 'package.json')).href
  expect(() => oaCommands(root, manifest)).toThrow('@openatelier/oa-cli/lib/types/bin.js')
})
