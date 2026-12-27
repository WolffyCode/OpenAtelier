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
const faults = vi.hoisted(() => ({ collision: '', failLink: '', swap: '', occupy: false, partial: '', concurrent: '' }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    async symlink(target: string, link: string) {
      if (link === faults.failLink) {
        faults.failLink = ''
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      }
      if (link === faults.collision) await fs.writeFile(link, 'occupied')
      await fs.symlink(target, link)
    },
    async rename(from: string, to: string) {
      const swap = from === faults.swap
      if (swap) {
        await fs.unlink(from)
        await fs.writeFile(from, 'replacement')
      }
      await fs.rename(from, to)
      if (swap && faults.occupy) await fs.writeFile(from, 'new owner')
    },
    async open(path: string, flags: number, mode?: number) {
      const handle = await fs.open(path, flags, mode)
      if (path === faults.partial) {
        const append = handle.appendFile.bind(handle)
        handle.appendFile = async (data) => {
          assert(Buffer.isBuffer(data))
          await append(data.subarray(0, -2))
          if (faults.concurrent) await append(faults.concurrent)
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
        }
      }
      return handle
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
  await bundleId(options.appPath, 'com.wolffycode.openatelier.canvas')
  await bundleId(other.appPath, 'com.wolffycode.openatelier')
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

it('does not remove a replacement, and restores the original after a failed repair', async () => {
  const { options, home, link } = await fixture()
  const installed = await runOaCommand(options, 'install', (await inspectOaCommand(options)).seen)
  await unlink(link)
  const stale = join(home, 'OpenAtelier Gone.app', launcher)
  await symlink(stale, link)
  const current = await runOaCommand(options, 'remove', installed.seen)
  expect(current.state).toEqual({ kind: 'moved', target: stale })
  faults.failLink = link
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
  const shell = await fakeShell(home, 'zsh', '/bin/sleep 30 & echo $! > "$HOME/child"; wait')
  const start = performance.now()
  expect((await inspectOaCommand({ ...options, shell })).state).toEqual({ kind: 'installed', reach: { kind: 'unknown' } })
  expect(performance.now() - start).toBeGreaterThanOrEqual(4900)
  const child = Number(await readFile(join(home, 'child'), 'utf8'))
  assert(Number.isInteger(child) && child > 1)
  await vi.waitFor(() => { expect(() => { process.kill(child, 0) }).toThrow(/ESRCH/u) })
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
  expect(before.state).toEqual({ kind: 'absent', line })
  const installed = await runOaCommand(context, 'install', before.seen)
  expect(installed.state).toEqual({ kind: 'installed', reach: { kind: 'not-on-path', line } })
  await expect(lstat(rc)).rejects.toMatchObject({ code: 'ENOENT' })
})

async function bundleId(bundle: string, id: string) {
  const manifest = '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>' + id + '</string></dict></plist>'
  await writeFile(join(bundle, 'Contents/Info.plist'), manifest)
}

it.each(['remove', 'repair'] as const)('puts back an unrelated file swapped in just before %s', async (action) => {
  const { options, link, home, target } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(action === 'remove' ? target : join(home, 'OpenAtelier Old.app', launcher), link)
  const before = await inspectOaCommand(options)
  faults.swap = link
  faults.occupy = false
  const result = await runOaCommand(options, action, before.seen)
  expect(result.state.kind).toBe('taken')
  expect(await readFile(link, 'utf8')).toBe('replacement')
  expect(await readdir(dirname(link))).toEqual(['oa'])
})

it('preserves both files if the name is occupied again during recovery', async () => {
  const { options, link, target } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(target, link)
  const before = await inspectOaCommand(options)
  faults.swap = link
  faults.occupy = true
  await expect(runOaCommand(options, 'remove', before.seen)).rejects.toMatchObject({ code: 'EEXIST' })
  expect(await readFile(link, 'utf8')).toBe('new owner')
  const saved = (await readdir(dirname(link))).find(name => name.startsWith('.oa-'))
  assert(saved)
  expect(await readFile(join(dirname(link), saved), 'utf8')).toBe('replacement')
})

it.each(['', 'user edit'])('truncates a partial rc append only if its entire suffix is ours (%s)', async (concurrent) => {
  const { home, options, rc } = await fixture()
  const before = "alias ll='ls -l'\n# 中文\n"
  await writeFile(rc, before)
  const shell = await fakeShell(home, 'zsh', "printf '\\0OA_PATH\\0/bin\\0\\0OA_END\\0'")
  const login = { ...options, shell }
  const seen = await inspectOaCommand(login)
  faults.partial = rc
  faults.concurrent = concurrent
  const result = await runOaCommand(login, 'install', seen.seen)
  expect(result.state).toMatchObject({ kind: 'installed', reach: { kind: 'not-on-path', line } })
  const after = await readFile(rc, 'utf8')
  if (concurrent) expect(after).toBe(before + '\n# Added by OpenAtelier\n' + line.slice(0, -1) + concurrent)
  else expect(after).toBe(before)
})

it('finishes on the marker even if a background job holds stdout, with stdin closed and autostart disabled', async () => {
  const { home, options, link, target } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  await symlink(target, link)
  const shell = await fakeShell(home, 'zsh', [
    'read reply && exit 1',
    '[ "$DISABLE_AUTO_UPDATE:$ZSH_TMUX_AUTOSTARTED:$ZSH_TMUX_AUTOSTART" = true:true:false ] || exit 1',
    '/bin/sleep 2 &',
    "printf '\\0OA_PATH\\0%s/.local/bin/\\0%s/.local/bin//oa\\n\\0OA_END\\0' \"$HOME\" \"$HOME\"",
  ].join('\n'))
  const start = performance.now()
  expect((await inspectOaCommand({ ...options, shell })).state).toEqual({ kind: 'installed', reach: { kind: 'found' } })
  expect(performance.now() - start).toBeLessThan(1800)
})

it.each(['different id', 'missing bundle', 'not a directory'])('never manages a foreign bundle link (%s)', async (kind) => {
  const { home, options, link } = await fixture()
  await mkdir(dirname(link), { recursive: true })
  const bundle = join(home, 'OpenAudible.app')
  const target = join(bundle, launcher)
  if (kind === 'different id') {
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, 'someone else')
    await bundleId(bundle, 'com.wolffycode.openatelierwrong')
  } else if (kind === 'not a directory') await writeFile(bundle, 'data')
  await symlink(target, link)
  const before = await inspectOaCommand(options)
  expect(before.state).toEqual({ kind: 'taken', target })
  await runOaCommand(options, 'repair', before.seen)
  await runOaCommand(options, 'remove', before.seen)
  expect(await readlink(link)).toBe(target)
})

it('reports absence for a non-directory parent without replacing it', async () => {
  const { options, home } = await fixture()
  await writeFile(join(home, '.local'), 'foreign')
  expect((await inspectOaCommand(options)).state).toEqual({ kind: 'absent' })
  expect(await readFile(join(home, '.local'), 'utf8')).toBe('foreign')
})
