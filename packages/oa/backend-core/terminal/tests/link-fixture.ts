import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import {
  alive, guardClient, identity, launchGuard, readProcesses, sessionSize, waitForEmpty, type Identity,
} from '@openatelier/backend-core-guard'
import { readEndpoints } from '../src/host/records.ts'
import { openTerminalLink, type TerminalLink } from '../src/link/index.ts'
import { palette } from './screen-helpers.ts'
import { fakeLayout, options, program } from './link-worker.ts'

export async function until<T>(read: () => T | Promise<T>, timeout = 5000) {
  const deadline = performance.now() + timeout
  do {
    const value = await read()
    if (value) return value as NonNullable<T>
    await delay(10)
  } while (performance.now() < deadline)
  throw new Error('等待终端连接状态变化超时')
}

export async function linkFixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-link-'))
  writeFileSync(join(root, '.zshrc'), 'unset HISTFILE\nPROMPT="READY> "\nprint -r -- $$ >> children\n')
  const config = { root, version: 'test', backend: program(root, 'backend') }
  const { guard } = await launchGuard(config)
  const control = guardClient(guard.path)
  const links = new Set<Awaited<ReturnType<typeof openTerminalLink>>>()
  const sessions = join(root, 'sessions')
  function leaders(): Parameters<typeof sessionSize>[0][] {
    if (!existsSync(sessions)) return []
    return readFileSync(sessions, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  }
  const errors: unknown[] = []
  let closing: Promise<void> | undefined

  async function shutdown() {
    for (const link of links) link.dispose()
    const backend = await control.get('backend')
    const targets: Identity[] = [guard, ...await readEndpoints(root)]
    if (backend) targets.push(backend)
    await control.quit()
    assert.ok(await waitForEmpty(async () => {
      const table = await readProcesses()
      return targets.every(target => !alive(target, table))
    }, 12000))
    for (const leader of leaders()) {
      assert.ok(await waitForEmpty(async () => await sessionSize(leader) === 0, 4000), `残留会话 ${leader.pid}`)
    }
  }
  function quit() { return closing ??= shutdown() }
  t.after(async () => {
    await quit()
    rmSync(root, { recursive: true, force: true })
  })

  let layout = fakeLayout(null)
  async function open(version: string, tabs: string[] | null) {
    layout = fakeLayout(tabs)
    const link = await openTerminalLink({ root, guard: control, layout, palette,
      prepare: () => ({ version, program: program(root, version) }),
      report: error => errors.push(error) })
    links.add(link)
    return link
  }
  async function shell(id: string, nth = 1) {
    const file = join(root, id, 'children')
    const pid = await until(() => existsSync(file) ? Number(readFileSync(file, 'utf8').trim().split('\n')[nth - 1]) : 0)
    return identity(pid)
  }
  async function empty(target: Identity, timeout = 4000) {
    const leader = leaders().find(item => item.pid === target.pid)
    assert.ok(leader)
    assert.ok(await waitForEmpty(async () => await sessionSize(leader) === 0, timeout), `终端 ${target.pid} 仍有子进程`)
  }
  async function backend() {
    assert.equal((await launchGuard(config)).state, 'focused')
    const target = await control.get('backend')
    assert.ok(target)
    return target
  }
  function result(id: string) {
    const file = join(root, id, 'result')
    return existsSync(file) && readFileSync(file, 'utf8').trim()
  }
  return {
    root, open, quit, backend, shell, empty, result, control, errors,
    options: (id: string) => options(root, id), save: (ids: string[] | null) => layout.save(ids),
  }
}

export async function readColor(link: TerminalLink, app: Awaited<ReturnType<typeof linkFixture>>, id: string) {
  const view = await link.attach(id, () => {})
  const query = 'stty raw -echo; /usr/bin/perl -e \'print STDERR "\\e]11;?\\a"; sysread STDIN,$x,128; print unpack("H*",$x)\' > result; stty sane'
  await view.input({ type: 'text', text: query + '\r' })
  await until(() => app.result(id))
  assert.equal(app.result(id), Buffer.from('\x1b]11;rgb:0000/2b2b/3636\x1b\\').toString('hex'))
  view.close()
}
