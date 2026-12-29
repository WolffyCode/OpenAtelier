import assert from 'node:assert/strict'
import test from 'node:test'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { linkFixture } from './link-fixture.ts'

test('the 64 running slots include both hosts and concurrent starts, but not failed terminals', async (t) => {
  const app = await linkFixture(t)
  const ids = Array.from({ length: 66 }, (_, index) => `shell-${index}`)
  const old = await app.open('one', ids)
  await old.create(app.options('shell-0'))
  old.dispose()
  const link = await app.open('two', [...ids, 'failed'])
  await link.create({ ...app.options('failed'), shell: app.root + '/missing' })
  await app.save(ids)
  for (let i = 1; i < 63; i += 2) {
    await Promise.all([link.create(app.options(`shell-${i}`)), link.create(app.options(`shell-${i + 1}`))])
  }
  const [last, overflow] = await Promise.all([link.create(app.options('shell-63')), link.create(app.options('shell-64'))])
  assert.equal(last.state, 'running')
  assert.equal(overflow.state, 'failed')
  assert.equal(link.interrupted().length, 64)
  const frames: TerminalDown[] = []
  await link.attach('shell-64', frame => frames.push(frame))
  const first = frames[0]
  assert.ok(first?.type === 'screen')
  assert.match(first.text, /已经开了 64 个/)
  assert.equal((await link.create(app.options('shell-0'))).state, 'running')
  await link.close('shell-0')
  assert.equal((await link.create(app.options('shell-65'))).state, 'running')
  assert.equal(link.interrupted().length, 64)
  for (let i = 1; i < 64; i += 4) await Promise.all(ids.slice(i, i + 4).map(id => link.close(id)))
  await link.close('shell-65')
  assert.equal(link.interrupted().length, 0)
})
