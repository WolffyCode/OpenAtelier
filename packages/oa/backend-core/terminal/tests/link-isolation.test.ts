import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, readProcesses, signal } from '@openatelier/backend-core-guard'
import { readEndpoints } from '../src/host/records.ts'
import type { TerminalLink } from '../src/link/index.ts'
import { linkFixture, readColor, until } from './link-fixture.ts'
import { palette } from './screen-helpers.ts'

async function holdHangup(app: Awaited<ReturnType<typeof linkFixture>>, link: TerminalLink, id: string) {
  const shell = await app.shell(id)
  const view = await link.attach(id, () => {})
  await view.input({ type: 'text', text: '(trap \'\' HUP TERM; exec /bin/sleep 30) & echo $! > result\r' })
  return until(async () => {
    const pid = Number(app.result(id))
    if (!pid) return
    const row = (await readProcesses(pid)).get(pid)
    if (row?.program === 'sleep' && row.parent === shell.pid) return row
  })
}

test('a rejected close is visible and retryable, and does not destroy the still-running screen', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('a', ['retry'])
  const options = app.options('retry')
  const initial = await link.create(options)
  const shell = await app.shell('retry')
  const deny = join(options.cwd, 'deny-close')
  writeFileSync(deny, '')
  try {
    await assert.rejects(link.close('retry'), /模拟收尾失败/)
    assert.deepEqual(link.getSnapshot(), [initial])
    assert.deepEqual(await link.create(options), initial)
    const screen = await link.attach('retry', () => {})
    await screen.input({ type: 'text', text: 'print -r -- $$ > result\r' })
    await until(() => app.result('retry') === String(shell.pid))
  } finally {
    rmSync(deny)
  }
  await link.close('retry')
  await app.empty(shell)
  assert.deepEqual(link.getSnapshot(), [])
  assert.equal((await link.create(options)).state, 'running')
})

test('a failed session does not cut short the shutdown of its hangup-resistant neighbor', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('a', ['broken', 'neighbor'])
  const bad = app.options('broken')
  await link.create(bad)
  await link.create(app.options('neighbor'))
  const neighbor = await app.shell('neighbor')
  const child = await holdHangup(app, link, 'neighbor')
  try {
    writeFileSync(join(bad.cwd, 'deny-close'), '')
    await assert.rejects(link.close('broken'), /模拟收尾失败/)
    link.dispose()
    await app.control.stop('terminal:a')
    assert.equal(alive(child), false)
    await app.empty(neighbor)
  } finally {
    if (alive(child)) signal(child, 'SIGKILL')
  }
})

test('restoring the last ID during irreversible close starts one replacement on the current host', async (t) => {
  const app = await linkFixture(t)
  const prior = await app.open('a', ['again'])
  const options = app.options('again')
  await prior.create(options)
  const child = await holdHangup(app, prior, 'again')
  prior.dispose()
  const old = await app.control.get('terminal:a')
  assert.ok(old)
  const link = await app.open('b', ['again', 'other'])
  try {
    await link.create(app.options('other'))
    const other = await app.shell('other')
    await until(() => link.getSnapshot().length === 2)
    await app.save(['other'])
    await delay(8200)
    assert.ok(alive(child))
    await app.save(['other', 'again'])
    const fresh = await link.create(options)
    assert.ok(!alive(old))
    assert.ok(alive(other))
    assert.equal(fresh.state, 'running')
    const shell = await app.shell('again', 2)
    await until(async () => (await readEndpoints(app.root)).length === 1)
    const [owner] = await readEndpoints(app.root)
    assert.equal(owner?.version, 'b')
    assert.deepEqual(new Set(owner.ids), new Set(['again', 'other']))
    assert.equal(fresh.cwd, options.cwd)
    assert.ok(alive(shell))
    const view = await link.attach('again', () => {})
    await view.input({ type: 'text', text: 'print -r -- $$ > result\r' })
    await until(() => app.result('again') === String(shell.pid))
  } finally {
    if (alive(child)) signal(child, 'SIGKILL')
  }
})

test('after handshake a stalled old host does not block either broadcast to the current host', async (t) => {
  const app = await linkFixture(t)
  const prior = await app.open('a', ['old'])
  await prior.create(app.options('old'))
  prior.dispose()
  const link = await app.open('b', ['old', 'new'])
  await link.create(app.options('new'))
  await until(() => link.getSnapshot().length === 2)
  const worker = await app.control.get('terminal:a')
  assert.ok(worker && signal(worker, 'SIGSTOP'))
  try {
    const saved = app.save(['old']).then(() => 'saved')
    const changed = link.setPalette({ ...palette, background: '#804030' }).then(() => 'palette')
    const both = Promise.all([saved, changed])
    assert.deepEqual(await Promise.race([both, delay(1500, null, { ref: false })]), ['saved', 'palette'])
    assert.ok(!link.getSnapshot().some(item => item.id === 'new'))
    assert.equal((await link.create(app.options('more'))).state, 'running')
    await app.save(['new', 'more'])
    await link.setPalette({ ...palette, background: '#123456' })
    await app.save(['old', 'more'])
    await readColor(link, app, 'more')
  } finally {
    assert.ok(signal(worker, 'SIGCONT'))
  }
  await until(() => link.getSnapshot().some(item => item.id === 'old'))
  assert.deepEqual(new Set(link.getSnapshot().map(item => item.id)), new Set(['old', 'more']))
  await readColor(link, app, 'old')
})

test('the late hello roster is never published after the saved tabs changed', async (t) => {
  const app = await linkFixture(t)
  const prior = await app.open('a', ['old'])
  await prior.create(app.options('old'))
  prior.dispose()
  const original = await app.shell('old')
  const worker = await app.control.get('terminal:a')
  assert.ok(worker && signal(worker, 'SIGSTOP'))
  const snapshots: string[][] = []
  const interruptions: string[][] = []
  let link: TerminalLink
  try {
    link = await app.open('b', ['old', 'new'])
    await link.create(app.options('new'))
    link.subscribe(() => {
      snapshots.push(link.getSnapshot().map(item => item.id))
      interruptions.push(link.interrupted().map(item => item.id))
    })
    await app.save(['new'])
  } finally {
    assert.ok(signal(worker, 'SIGCONT'))
  }
  await link.rename('old', 'barrier')
  assert.ok(snapshots.length)
  for (const row of [...snapshots, ...interruptions]) assert.deepEqual(row, ['new'])
  await app.save(['old', 'new'])
  await until(() => link.getSnapshot().some(item => item.title === 'barrier'))
  const view = await link.attach('old', () => {})
  await view.input({ type: 'text', text: 'print -r -- $$ > result\r' })
  await until(() => app.result('old') === String(original.pid))
})
