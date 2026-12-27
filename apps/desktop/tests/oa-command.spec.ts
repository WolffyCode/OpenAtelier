/** Each login probe and command link lives inside one disposable home. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, onTestFinished, vi } from 'vitest'
import { inspectOaCommand, runOaCommand } from '../src/oa-command.ts'

const launcher = 'Contents/Resources/bin/oa'
const line = 'export PATH="$HOME/.local/bin:$PATH"'
const faults = vi.hoisted(() => ({ collision: '', failRename: '' }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    async symlink(target: string, link: string) {
      if (link === faults.collision) await fs.writeFile(link, 'occupied')
      await fs.symlink(target, link)
    },
    async rename(from: string, to: string) {
      if (to === faults.failRename) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      await fs.rename(from, to)
    },
  }
})

async function fixture(shell: string | null = null) {
  const temporary = await realpath(tmpdir())
  const home = await realpath(await mkdtemp(join(temporary, 'oa shell-')))
  assert(home.startsWith(temporary + sep) && dirname(home) === temporary, 'Only temporary homes may be used')
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const appPath = join(home, 'OpenAtelier Canvas.app')
  const target = join(appPath, launcher)
  const link = join(home, '.local/bin/oa')
  const rc = join(home, '.zshrc')
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, '#!/bin/sh\nprintf "fixture %s" "$1"\n', { mode: 0o755 })
  const options = { home, shell, appPath }
  return { home, target, link, rc, options }
}

async function fakeShell(home: string, name: string, body: string) {
  const shell = join(home, name)
  await writeFile(shell, '#!/bin/sh\n[ "$1" = "-ilc" ] || exit 2\n' + body + '\n', { mode: 0o755 })
  return shell
}

it('installs, follows a moved bundle, repairs and removes only the link in a real zsh login', async () => {
  const { options, home, target, link, rc } = await fixture('/bin/zsh')
  const before = await inspectOaCommand(options)
  expect(before.state).toEqual({ kind: 'absent', rcFile: rc })
  const installed = await runOaCommand(options, 'install', before.seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'found' } })
  expect(await readlink(link)).toBe(target)
  const { stdout } = await promisify(execFile)('/bin/zsh', ['-ilc', 'oa --help'], {
    cwd: home, env: { HOME: home, ZDOTDIR: home, PATH: '/usr/bin:/bin' },
  })
  expect(stdout).toContain('fixture --help')
  const moved = { ...options, appPath: join(home, 'Moved OpenAtelier.app') }
  await rename(options.appPath, moved.appPath)
  const disconnected = await inspectOaCommand(moved)
  expect(disconnected.state).toEqual({ kind: 'moved', target })
  const repaired = await runOaCommand(moved, 'repair', disconnected.seen)
  expect(await readlink(link)).toBe(join(moved.appPath, launcher))
  expect((await runOaCommand(moved, 'remove', repaired.seen)).state).toEqual({ kind: 'absent' })
  await expect(lstat(link)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(rc, 'utf8')).toBe('\n# Added by OpenAtelier\n' + line + '\n')
})

it.each(['/Volumes/Installer/Example.app', '/tmp/AppTranslocation/temporary/Example.app'])('blocks every action from %s', async (appPath) => {
  const { options, link } = await fixture()
  const temporary = { ...options, appPath }
  const inspected = await inspectOaCommand(temporary)
  expect(inspected.state).toEqual({ kind: 'temporary' })
  for (const action of ['install', 'repair', 'remove'] as const) {
    expect(await runOaCommand(temporary, action, inspected.seen)).toEqual(inspected)
  }
  await expect(lstat(link)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('recognizes a relative link and distinguishes an installed copy from a moved one', async () => {
  const { options, home, target, link } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(relative(dirname(link), target), link)
  expect((await inspectOaCommand(options)).state.kind).toBe('installed')
  const other = { ...options, appPath: join(home, 'OpenAtelier.app') }
  const replacement = join(other.appPath, launcher)
  await mkdir(dirname(replacement), { recursive: true })
  await writeFile(replacement, 'release', { mode: 0o755 })
  const seen = await inspectOaCommand(other)
  expect(seen.state).toEqual({ kind: 'other-copy', target })
  await runOaCommand(other, 'remove', seen.seen)
  expect(await readlink(link)).toBe(relative(dirname(link), target))
  expect((await runOaCommand(other, 'repair', seen.seen)).state.kind).toBe('installed')
  expect(await readlink(link)).toBe(replacement)
  await unlink(replacement)
  const moved = await inspectOaCommand(options)
  expect(moved.state.kind).toBe('moved')
  await runOaCommand(options, 'remove', moved.seen)
  await expect(lstat(link)).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['file', 'directory', 'link', 'dangling', 'linked directory'])('never takes over another %s', async (kind) => {
  const { options, home, link } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  const foreign = join(home, 'other')
  if (kind === 'file') await writeFile(link, 'original')
  else if (kind === 'directory') await mkdir(link)
  else {
    if (kind === 'link') await writeFile(foreign, 'original')
    if (kind === 'linked directory') await mkdir(foreign)
    await symlink(foreign, link)
  }
  const previous = await inspectOaCommand(options)
  expect(previous.state.kind).toBe('taken')
  for (const action of ['repair', 'remove', 'install'] as const) {
    expect(await runOaCommand(options, action, previous.seen)).toEqual(previous)
  }
  if (kind === 'file' || kind === 'link') expect(await readFile(link, 'utf8')).toBe('original')
})

it('leaves an entry that appears before the click or during symlink creation alone', async () => {
  const { options, link } = await fixture()
  const { seen } = await inspectOaCommand(options)
  await mkdir(dirname(link), { recursive: true })
  await writeFile(link, 'before click')
  expect((await runOaCommand(options, 'install', seen)).state.kind).toBe('taken')
  expect(await readFile(link, 'utf8')).toBe('before click')
  await unlink(link)
  faults.collision = link
  expect((await runOaCommand(options, 'install', seen)).state.kind).toBe('taken')
  expect(await readFile(link, 'utf8')).toBe('occupied')
})

it('does not remove a replacement, and cleans up a failed atomic repair without moving the original', async () => {
  const { options, home, link } = await fixture()
  const installed = await runOaCommand(options, 'install', (await inspectOaCommand(options)).seen)
  await unlink(link)
  const stale = join(home, 'Gone.app', launcher)
  await symlink(stale, link)
  const current = await runOaCommand(options, 'remove', installed.seen)
  expect(current.state).toEqual({ kind: 'moved', target: stale })
  faults.failRename = link
  await expect(runOaCommand(options, 'repair', current.seen)).rejects.toMatchObject({ code: 'EACCES', message: 'permission denied' })
  expect(await readlink(link)).toBe(stale)
  expect(await readdir(dirname(link))).toEqual(['oa'])
})

it.each([
  ['zsh', '.zshrc', line], ['bash', '.bash_profile', line], ['fish', '.config/fish/config.fish', 'fish_add_path $HOME/.local/bin'],
] as const)('appends the %s path once and reports the exact file', async (name, file, command) => {
  const { options, home } = await fixture()
  const shell = await fakeShell(home, name, "printf 'noise\\0OA_PATH\\0/bin\\0\\0OA_END\\0more noise'")
  const profile = join(home, file)
  const context = { ...options, shell }
  const current = await inspectOaCommand(context)
  expect(current.state).toEqual({ kind: 'absent', rcFile: profile })
  const installed = await runOaCommand(context, 'install', current.seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'not-on-path', rcFile: profile, line: command } })
  await runOaCommand(context, 'install', installed.seen)
  expect(await readFile(profile, 'utf8')).toBe('\n# Added by OpenAtelier\n' + command + '\n')
})

it.each(['mentioned', 'readonly', 'linked', 'existing'])('preserves the original profile bytes for %s', async (kind) => {
  const { options, home, rc } = await fixture()
  const shell = await fakeShell(home, 'zsh', "printf '\\0OA_PATH\\0/bin\\0\\0OA_END\\0'")
  const original = kind === 'mentioned' ? '# .local/bin later' : 'original'
  await writeFile(rc, original)
  if (kind === 'readonly') await chmod(rc, 0o400)
  if (kind === 'linked') {
    await rename(rc, rc + '.original')
    await symlink(rc + '.original', rc)
  }
  const context = { ...options, shell }
  const absent = await inspectOaCommand(context)
  const result = await runOaCommand(context, 'install', absent.seen)
  expect(result.state).toMatchObject({ kind: 'installed', reach: { kind: 'not-on-path', line } })
  const expected = kind === 'existing' ? original + '\n# Added by OpenAtelier\n' + line + '\n' : original
  expect(await readFile(rc, 'utf8')).toBe(expected)
})

it('uses one login query, ignores unrelated output and detects a shadowing executable', async () => {
  const { options, home, rc, link, target } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(target, link)
  const shell = await fakeShell(home, 'bash', "echo probe >> \"$HOME/count\"\nprintf 'prefix\\0OA_PATH\\0/bin\\0/bin/oa\\n\\0OA_END\\0post'")
  expect((await inspectOaCommand({ ...options, shell })).state).toEqual({ kind: 'installed', reach: { kind: 'shadowed', by: '/bin/oa' } })
  expect(await readFile(join(home, 'count'), 'utf8')).toBe('probe\n')
  await expect(lstat(rc)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps a missing shell unknown without writing a profile', async () => {
  const { options, home, rc } = await fixture()
  const shell = join(home, 'zsh')
  const installed = await runOaCommand({ ...options, shell }, 'install', (await inspectOaCommand(options)).seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'unknown' } })
  await expect(lstat(rc)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('times out an unresponsive login shell after five seconds', async () => {
  const { options, home, rc, link, target } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(target, link)
  const shell = await fakeShell(home, 'zsh', 'exec /bin/sleep 30')
  const start = performance.now()
  expect((await inspectOaCommand({ ...options, shell })).state).toEqual({ kind: 'installed', reach: { kind: 'unknown' } })
  expect(performance.now() - start).toBeGreaterThanOrEqual(4900)
  await expect(lstat(rc)).rejects.toMatchObject({ code: 'ENOENT' })
}, 10000)

it('uses the bash login path without changing a profile that already exposes the local bin', async () => {
  const { options, home } = await fixture('/bin/bash')
  const profile = join(home, '.bash_profile')
  const contents = '# custom setup\n' + line + '\n'
  await writeFile(profile, contents)
  const before = await inspectOaCommand(options)
  expect(before.state).toEqual({ kind: 'absent' })
  const installed = await runOaCommand(options, 'install', before.seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'found' } })
  expect(await readFile(profile, 'utf8')).toBe(contents)
})

it('supplies a manual line for an unrecognized shell and does not write its profile', async () => {
  const { options, home, rc } = await fixture()
  const shell = await fakeShell(home, 'sh', "printf '\\0OA_PATH\\0/bin\\0\\0OA_END\\0'")
  const context = { ...options, shell }
  const before = await inspectOaCommand(context)
  expect(before.state).toEqual({ kind: 'absent' })
  const installed = await runOaCommand(context, 'install', before.seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'not-on-path', line } })
  await expect(lstat(rc)).rejects.toMatchObject({ code: 'ENOENT' })
})
