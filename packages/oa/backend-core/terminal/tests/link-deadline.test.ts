import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { alive } from '@openatelier/backend-core-guard'
import { linkFixture, until } from './link-fixture.ts'

test('create and attach at 7.9 seconds renew the full deadline, but only a saved tab cancels it', async (t) => {
  const app = await linkFixture(t)
  const ids = ['create-saved', 'attach-saved', 'create-lost', 'attach-lost', 'closed', 'kept', 'undo']
  const link = await app.open('one', ids)
  const originals = await Promise.all(ids.map(async (id) => {
    await link.create(app.options(id))
    return app.shell(id)
  }))
  const [created, attached, missingCreate, missingAttach, closed, kept, undo] = originals
  assert.ok(created && attached && missingCreate && missingAttach && closed && kept && undo)
  const oldScreen = await link.attach('closed', () => {})
  await oldScreen.input({ type: 'text', text: 'print -r -- previous-shell; print -r -- $$ > result\r' })
  await until(() => app.result('closed') === String(closed.pid))
  const start = performance.now()
  await app.save(['kept'])
  assert.deepEqual(link.getSnapshot().map(item => item.id), ['kept'])
  assert.deepEqual(link.interrupted().map(item => item.id), ['kept'])
  await app.save(['kept', 'undo'])
  const saved = ['kept', 'undo', 'create-saved', 'attach-saved']
  await delay(start + 7900 - performance.now())
  const contact = performance.now()
  await Promise.all([
    link.create(app.options('create-saved')), link.attach('attach-saved', () => {}),
    link.create(app.options('create-lost')), link.attach('attach-lost', () => {}),
  ])
  await delay(100)
  await app.save(saved)
  await oldScreen.done
  await app.empty(closed)
  assert.ok(performance.now() - start >= 8000)
  assert.equal(link.getSnapshot().length, 4)
  const reopened = await link.create(app.options('closed'))
  const replacement = await app.shell('closed', 2)
  const frames: TerminalDown[] = []
  await link.attach('closed', frame => frames.push(frame))
  const first = frames[0]
  assert.ok(first?.type === 'screen')
  assert.doesNotMatch(first.text, /previous-shell/)
  assert.notDeepEqual(replacement, closed)
  assert.equal(reopened.cwd, app.options('closed').cwd)
  await delay(contact + 7700 - performance.now())
  for (const shell of [missingCreate, missingAttach, created, attached, kept, undo]) assert.ok(alive(shell))
  await Promise.all([app.empty(missingCreate), app.empty(missingAttach)])
  assert.ok(performance.now() - contact >= 8000)
  await until(() => link.getSnapshot().length === 5)
  for (const shell of [created, attached, kept, undo, replacement]) assert.ok(alive(shell))
})

test('a stale window at 7.9 seconds without a subsequent save renews the deadline exactly once', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['create', 'attach'])
  await Promise.all(['create', 'attach'].map(id => link.create(app.options(id))))
  const shells = await Promise.all(['create', 'attach'].map(id => app.shell(id)))
  const start = performance.now()
  await app.save([])
  await delay(start + 7900 - performance.now())
  const renewed = performance.now()
  await Promise.all([link.create(app.options('create')), link.attach('attach', () => {})])
  await delay(renewed + 7700 - performance.now())
  for (const shell of shells) assert.ok(alive(shell))
  await Promise.all(shells.map(shell => app.empty(shell)))
  assert.ok(performance.now() - renewed >= 8000)
})

test('a shell whose tab closed before it was up ends in eight seconds, but not one that a page is showing', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['other'])
  for (const id of ['closed', 'unsaved']) await link.create(app.options(id))
  const closed = await app.shell('closed')
  const unsaved = await app.shell('unsaved')
  const view = await link.attach('unsaved', () => {})
  view.close()
  assert.deepEqual(link.getSnapshot().map(item => item.id), ['closed', 'unsaved'])
  await delay(6500)
  assert.ok(alive(closed))
  await until(() => !alive(closed), 5000)
  await until(() => link.getSnapshot().length === 1)
  await delay(500)
  assert.ok(alive(unsaved))
})
