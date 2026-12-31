import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { installationState, recordHandoff, runningInstaller } from '../src/install-handoff.ts'

const homes: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of homes.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'oa-install-'))
  homes.push(home)
  const identifier = 'org.example.verify.beta'
  const profile = join(home, 'profile')
  mkdirSync(profile, { mode: 0o700 })
  const marker = join(profile, 'install-handoff.json')
  const bundle = join(home, 'Applications/OpenAtelier Test.app')
  const location = join(home, 'Library/Caches', identifier + '.ShipIt')
  const plist = join(location, 'ShipItState.plist')
  const staged = join(location, 'update.ABC123/OpenAtelier Test.app')
  const helper = join(bundle, 'Contents/Frameworks/Squirrel.framework/Resources/ShipIt')
  const app = { home, profile, bundle, uid: process.getuid!(), version: '0.1.0' }
  const request = { bundleIdentifier: identifier, targetBundleURL: pathToFileURL(bundle).href + '/',
    updateBundleURL: pathToFileURL(staged).href + '/', launchAfterInstallation: true }
  function binary(path: string, data: object) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const bytes = execFileSync('/usr/bin/plutil', ['-convert', 'binary1', '-o', '-', '-'], { input: JSON.stringify(data) })
    writeFileSync(path, bytes, { mode: 0o600 })
  }
  function product(path: string, version: string, id = identifier) {
    binary(join(path, 'Contents/Info.plist'), { CFBundleIdentifier: id, CFBundleShortVersionString: version })
  }
  product(bundle, app.version)
  product(staged, '0.1.1')
  binary(plist, request)
  return { app, bundle, marker, helper, plist, staged, product, request, binary }
}

const retry = { action: 'start', interrupted: '0.1.1' }
const darwin = it.runIf(process.platform === 'darwin')

darwin('a matching installation rejects an old launch and allows the native relaunch immediately', () => {
  const { app, marker } = fixture()
  const active = vi.fn(() => true)
  expect(installationState(app, active)).toEqual({ action: 'start' })
  expect(active).not.toHaveBeenCalled()
  recordHandoff(app, '0.1.1')
  for (let i = 0; i < 2; i++) expect(installationState(app, active)).toEqual({ action: 'leave', attempt: expect.any(String) })
  expect(installationState({ ...app, version: '0.1.1' }, active)).toEqual({ action: 'start', launch: { attempt: expect.any(String) } })
  expect(active).toHaveBeenCalledTimes(2)
  expect(existsSync(marker)).toBe(false)
})

darwin('a cancelled installation admits the old version and a later retry replaces its record', () => {
  const { app, marker, staged, product } = fixture()
  recordHandoff(app, '0.1.1')
  expect(installationState(app, () => false)).toEqual(retry)
  expect(installationState(app, () => { throw new Error('unavailable') })).toEqual(retry)
  expect(() => recordHandoff(app, '0.1.0')).toThrow()
  expect(() => recordHandoff(app, undefined)).toThrow()
  expect(JSON.parse(readFileSync(marker, 'utf8')).target).toBe('0.1.1')
  product(staged, '0.1.2')
  recordHandoff(app, '0.1.2')
  expect(installationState(app, () => true)).toEqual({ action: 'leave', attempt: expect.any(String) })
})

darwin('an old or future receipt and a different account or app can never block startup', () => {
  const { app, marker, plist } = fixture()
  recordHandoff(app, '0.1.1')
  const active = vi.fn(() => true)
  expect(installationState({ ...app, uid: app.uid + 1 }, active)).toEqual({ action: 'start' })
  expect(installationState({ ...app, bundle: app.bundle + '.other' }, active)).toEqual({ action: 'start' })
  const value = JSON.parse(readFileSync(marker, 'utf8'))
  for (const age of [24 * 60 * 60_000, -60_000]) {
    writeFileSync(marker, JSON.stringify({ ...value, requested: Date.now() - age }))
    expect(installationState(app, active)).toEqual(retry)
  }
  recordHandoff(app, '0.1.1')
  utimesSync(plist, new Date(0), new Date(0))
  expect(installationState(app, active)).toEqual(retry)
  expect(active).not.toHaveBeenCalled()
})

darwin('a running helper for an unrelated task or an unsafe request is insufficient', () => {
  const { app, staged, product, request, plist, binary, marker } = fixture()
  recordHandoff(app, '0.1.1')
  const active = vi.fn(() => true)
  for (const change of [{ launchAfterInstallation: false }, { targetBundleURL: request.updateBundleURL },
    { bundleIdentifier: 'org.example.other' }, { updateBundleURL: 'file:///tmp/other.app' }, { updateBundleURL: 'https://example.invalid/' }]) {
    binary(plist, { ...request, ...change })
    expect(installationState(app, active)).toEqual(retry)
  }
  binary(plist, request)
  product(staged, '0.1.1', 'org.example.other')
  expect(installationState(app, active)).toEqual(retry)
  product(staged, '0.1.2')
  expect(installationState(app, active)).toEqual(retry)
  product(staged, '0.1.1')
  chmodSync(plist, 0o644)
  expect(installationState(app, active)).toEqual(retry)
  rmSync(plist)
  symlinkSync(marker, plist)
  expect(installationState(app, active)).toEqual(retry)
  rmSync(plist)
  expect(installationState(app, active)).toEqual(retry)
  writeFileSync(marker, 'bad')
  expect(installationState(app, active)).toEqual({ action: 'start' })
  expect(active).not.toHaveBeenCalled()
})

darwin.each(['unrelated', 'current', 'canonical', 'helper', 'alias'] as const)('match only the live installer belonging to this app (%s)', async kind => {
  const { app, helper } = fixture()
  recordHandoff(app, '0.1.1')
  const framework = dirname(dirname(helper))
  const canonical = join(framework, 'Versions/A/Resources/ShipIt')
  mkdirSync(dirname(canonical), { recursive: true })
  symlinkSync('A', join(framework, 'Versions/Current'))
  symlinkSync('Versions/Current/Resources', join(framework, 'Resources'))
  copyFileSync('/bin/sleep', helper)
  const unrelated = join(app.home, 'Other.app/Contents/Frameworks/Squirrel.framework/Resources/ShipIt')
  mkdirSync(dirname(unrelated), { recursive: true })
  copyFileSync('/bin/sleep', unrelated)
  const current = join(framework, 'Versions/Current/Resources/ShipIt')
  symlinkSync(app.bundle, join(app.home, 'Alias.app'))
  const alias = join(app.home, 'Alias.app/Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt')
  const child = spawn({ unrelated, current, canonical, helper, alias }[kind], ['20'], { stdio: 'ignore', env: {} })
  const done = once(child, 'exit')
  try {
    await once(child, 'spawn')
    expect(installationState({ ...app, bundle: join(app.home, 'Other.app') })).toEqual({ action: 'start' })
    expect(installationState({ ...app, uid: app.uid + 1 })).toEqual({ action: 'start' })
    expect(runningInstaller(app)).toBe(kind !== 'unrelated')
    expect(installationState(app)).toEqual(kind === 'unrelated' ? retry : { action: 'leave', attempt: expect.any(String) })
  } finally {
    child.kill('SIGTERM')
    await done
  }
  expect(installationState(app)).toEqual(retry)
})

darwin('the native destination and the reopened app can name the same physical bundle through aliases', () => {
  const { app, binary, plist, request, staged } = fixture()
  const alias = join(app.home, 'Alias.app')
  symlinkSync(app.bundle, alias)
  recordHandoff(app, '0.1.1')
  expect(installationState({ ...app, bundle: alias }, () => true)).toEqual({ action: 'leave', attempt: expect.any(String) })
  const linkedHome = join(app.home, 'LinkedHome')
  symlinkSync(app.home, linkedHome)
  binary(plist, {
    ...request, targetBundleURL: pathToFileURL(alias).href,
    updateBundleURL: pathToFileURL(staged.replace(app.home, linkedHome)).href,
  })
  expect(installationState(app, () => true)).toEqual({ action: 'leave', attempt: expect.any(String) })
})

darwin('a user-renamed current application still matches its original signed product name in staging', () => {
  const { app, staged, binary, product, request, plist } = fixture()
  recordHandoff(app, '0.1.1')
  const original = join(dirname(staged), 'Original.app')
  product(original, '0.1.1')
  binary(plist, { ...request, updateBundleURL: pathToFileURL(original).href })
  expect(installationState(app, () => true)).toEqual({ action: 'leave', attempt: expect.any(String) })
})

darwin('a legacy handoff identifies only the fresh target launch, once', () => {
  const { app, marker } = fixture()
  const alias = join(app.home, 'Reopened.app')
  symlinkSync(app.bundle, alias)
  const next = { ...app, bundle: alias, version: '0.1.1' }
  const request = { bundle: realpathSync(app.bundle), from: app.version, target: next.version, requested: Date.now() }
  for (const diff of [{ requested: Date.now() - 16 * 60000 }, { requested: Date.now() + 60000 }, { target: '0.1.2' }, { attempt: '../' }]) {
    writeFileSync(marker, JSON.stringify({ ...request, ...diff }), { mode: 0o600 })
    expect(installationState(next)).toEqual({ action: 'start' })
  }
  writeFileSync(marker, JSON.stringify(request), { mode: 0o600 })
  expect(installationState(next)).toEqual({ action: 'start', launch: {} })
  expect(installationState(next)).toEqual({ action: 'start' })
})
