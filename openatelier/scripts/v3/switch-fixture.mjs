/** Helpers for the two disposable installations created by switch-pack.mjs. */
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, identity, processes, waitForEmpty } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { terminalProtocol } from '../../../packages/oa/backend-core/terminal/lib/protocol.js'
import { runtimeHash } from '../../../packages/oa/backend-core/terminal/lib/runtime.js'
import { browser } from '../../apps/web/tests/browser.ts'
import { deployment, discard } from '../../apps/web/tests/deployment.ts'

export const server = resolve(import.meta.dirname, '../../..')
const base = dirname(server)
assert.equal(server, join(process.cwd(), 'server'))
assert.equal(dirname(base), realpathSync(tmpdir()))
assert.match(base, /\/oa-switch-[a-zA-Z0-9]{6}$/)
const other = join(base, 'other')
const terminal = 'packages/oa/backend-core/terminal'
export const bundle = join(server, terminal, 'lib/terminal-app')
const text = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(text(file))
const release = folder => json(join(folder, 'release.json'))
const initial = release(server)
const next = release(other)
assert.equal(initial.build, next.build)
assert.notEqual(initial.version, next.version)
const hash = text(bundle + '.sha256').trim()
for (const folder of [server, other]) {
  const dir = join(folder, terminal, 'lib/terminal-app')
  assert.equal(text(dir + '.sha256').trim(), hash)
  assert.equal(runtimeHash(dir), hash)
  assert.equal(realpathSync(join(folder, 'openatelier/apps/web/node_modules/@openatelier/backend-core-terminal')), join(folder, terminal))
}

export function swap() {
  const parked = join(base, 'parked')
  renameSync(server, parked)
  renameSync(other, server)
  renameSync(parked, other)
}

// Only change built artifacts in the spare package. The backend and worker must speak the same test protocol.
function variant(offset) {
  const dir = join(other, terminal)
  const file = join(dir, 'lib/protocol.js')
  const worker = join(dir, 'lib/terminal-app/worker.mjs')
  const digest = join(dir, 'lib/terminal-app.sha256')
  const original = [file, worker, digest].map(path => [path, text(path)])
  try {
    if (offset) {
      const source = text(file)
      const changed = source.replace('terminalProtocol = ' + terminalProtocol, 'terminalProtocol = ' + (terminalProtocol + offset))
      assert.notEqual(changed, source)
      writeFileSync(file, changed)
      execFileSync(join(other, 'node'), ['build.mjs'], { cwd: dir })
    } else {
      writeFileSync(worker, text(worker) + '\n// Alternate worker build.\n')
      writeFileSync(digest, runtimeHash(join(dir, 'lib/terminal-app')) + '\n')
    }
    assert.notEqual(text(digest).trim(), hash)
  } catch (error) {
    restore()
    throw error
  }
  function restore() {
    for (const [path, content] of original) writeFileSync(path, content)
  }
  return restore
}

export async function until(description, check, timeout = 15_000) {
  const end = performance.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await delay(50)
  } while (performance.now() < end)
  throw new Error('超时：' + description)
}

export function size(path) {
  return Number(execFileSync('du', ['-sk', path], { encoding: 'utf8' }).split(/\s/)[0])
}

// The cached worker runs with only the packages tree. Keep its observer beside its own channel.
function observe() {
  const observer = text(new URL('./switch-observe.mjs', import.meta.url))
  const originals = new Map()
  const copies = []
  function restore() {
    for (const [file, contents] of originals) writeFileSync(file, contents)
    for (const file of copies) rmSync(file, { force: true })
  }
  try {
    for (const folder of [server, other]) {
      const lib = join(folder, 'packages/oa/backend-core/guard/lib')
      const copy = join(lib, 'switch-observe.mjs')
      writeFileSync(copy, observer, { flag: 'wx' })
      copies.push(copy)
      for (const entry of ['daemon', 'worker']) {
        const file = join(lib, entry + '.js')
        originals.set(file, text(file))
        writeFileSync(file, "import './switch-observe.mjs'\n" + originals.get(file))
      }
    }
    return restore
  } catch (error) {
    restore()
    throw error
  }
}

export function application(t, { offset, reverse, trace = false, inherited = {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 's-')))
  const { dataRoot, file, settings, executablePath } = deployment(root)
  writeFileSync(file, JSON.stringify({ ...settings, providers: settings.providers.slice(0, 1) }))
  const home = join(root, 'home')
  mkdirSync(home, { mode: 0o700 })
  writeFileSync(join(home, '.zshrc'), 'unset HISTFILE\nPROMPT="demo %% "\n')
  const env = { HOME: home, OA_DATA_ROOT: dataRoot, TMPDIR: root, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8',
    PATH: executablePath + ':/usr/sbin:/sbin' }
  const current = join(dataRoot, 'run/guard/current')
  const records = join(dataRoot, 'run/terminal')
  const events = join(dataRoot, 'events')
  const history = () => existsSync(events) ? text(events).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  const holds = new Set()
  function hold(event) {
    const file = join(root, event + '.hold')
    holds.add(file)
    writeFileSync(file, '')
    return () => rmSync(file, { force: true })
  }
  const unobserve = trace && observe()
  const seen = new Map()
  const shellSessions = new Set()
  const pages = []
  let restore
  function remember(target) {
    seen.set(target.pid, { pid: target.pid, started: target.started })
    return target
  }
  function owner() {
    if (!existsSync(current)) return
    const entries = readdirSync(current)
    if (!entries.length) return
    assert.equal(entries.length, 1)
    const guard = json(join(current, entries[0]))
    assert.match(entries[0], /^[a-f0-9]{8}\.sock$/)
    assert.equal(guard.path, join(dirname(current), entries[0]))
    return remember(guard)
  }
  function hosts() {
    if (!existsSync(records)) return []
    return readdirSync(records).filter(name => /^[a-f0-9]{8}\.json$/.test(name)).map(name => {
      const { pid, started, version, protocol, shells } = json(join(records, name))
      for (const shell of shells) shellSessions.add(shell.pid)
      return remember({ pid, started, version, protocol, shells })
    })
  }
  function hostOf(pid) {
    const host = hosts().find(item => item.shells.some(shell => shell.pid === pid))
    if (host) remember(identity(pid))
    return host
  }
  function launcher() {
    const start = performance.now()
    const child = fork(join(server, 'openatelier/scripts/v3/switch-launch.mjs'), [file], {
      cwd: root, env: { ...inherited, ...env }, execPath: join(server, 'node'), execArgv: [], timeout: 100_000, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    return { child, start }
  }
  async function launch(expected) {
    const { child, start } = launcher()
    let reply
    child.once('message', message => { reply = message })
    const [code] = await once(child, 'close')
    const ms = Math.round(performance.now() - start)
    assert.equal(code, 0, '启动入口未正常退出')
    assert.ok(reply, '启动入口没有回话')
    if (reply.code) throw Object.assign(new Error(reply.message), { code: reply.code })
    assert.equal(reply.state, expected)
    assert.deepEqual(reply.guard, owner())
    assert.equal(new URL(reply.url).hostname, '127.0.0.1')
    const backend = await guardClient(reply.guard.path).get('backend')
    assert.ok(backend && alive(backend))
    return { ...reply, backend: remember(backend), ms }
  }
  const signIn = browser(t)
  async function service() {
    const session = await signIn((await launch('focused')).url)
    try { await session.backend['oa:app.bootstrap']() } finally { session.close() }

    const file = join(dataRoot, 'paseo/paseo.pid')
    return until('paseo 服务开始监听', () => {
      if (!existsSync(file)) return
      const { pid, listen } = json(file)
      if (listen) return remember(identity(pid))
    })
  }
  // Re-discover workers by their installation and working directory, including reparented children.
  // A descendant may also have changed directories while keeping its original session.
  function remaining() {
    const table = processes()
    const found = new Set()
    const sessions = new Set([...shellSessions, ...seen.keys()])
    for (const row of history()) sessions.add(row.pid)
    for (const target of seen.values()) if (alive(target, table)) found.add(target.pid)
    const scan = execFileSync('/usr/bin/perl', ['-', root, server, ...Array.from(sessions, String)], {
      encoding: 'utf8', env: {}, input: String.raw`
        use strict;
        my ($root, $server, @leaders) = @ARGV;
        my %sessions = map { $_ => 1 } @leaders;
        open my $ps, '-|', '/bin/ps', '-axww', '-o', 'pid=,command=' or die;
        while (<$ps>) {
          next unless /^\s*(\d+)\s+(.*)$/;
          my ($p, $command) = (int($1), $2);
          print "$p\n" if $sessions{syscall(310, $p)} || index($command, "$root/") >= 0 || index($command, "$server/") >= 0;
        }
        close $ps or die;
        open my $files, '-|', '/usr/sbin/lsof', '-nP', '-d', 'cwd', '-Fpn' or die;
        my $pid;
        while (<$files>) {
          $pid = $1 if /^p(\d+)/;
          print "$pid\n" if /^n\Q$root\E(?:\/|$)/;
        }
        close $files or die;
      `,
    })
    for (const pid of scan.trim().split('\n').map(Number)) {
      if (pid !== process.pid && table.has(pid)) found.add(pid)
    }
    return [...found]
  }
  async function empty(timeout = 20_000) {
    let left
    const clean = await waitForEmpty(async () => !(left = remaining()).length, timeout)
    assert.ok(clean, '退出后仍有进程 ' + left.join(', '))
  }
  async function quit() {
    const guard = owner()
    try {
      const table = processes()
      for (const host of hosts()) {
        for (const shell of host.shells) {
          if (!seen.has(shell.pid) && table.has(shell.pid)) remember(table.get(shell.pid))
        }
      }
    } finally {
      if (guard && alive(guard)) await guardClient(guard.path).quit()
    }
    await empty()
  }
  t.after(async () => {
    try {
      for (const file of holds) rmSync(file, { force: true })
      try { await Promise.all(pages.map(({ page }) => page.close())) } finally { await quit() }
      for (const { errors } of pages) assert.deepEqual(errors, [])
    } finally {
      if (release(server).version !== initial.version) swap()
      if (unobserve) unobserve()
      restore?.()
      discard(root)
    }
  })
  if (offset !== undefined) restore = variant(offset)
  if (reverse) swap()
  return { home, dataRoot, pages, launch, launcher, owner, hosts, hostOf, quit, empty, service, signIn, history, hold, remaining }
}
