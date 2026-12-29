import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, signal } from '@openatelier/backend-core-guard'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { linkFixture, until } from './link-fixture.ts'

const content = '甲\u2028乙\u2029丙\u0085丁'

for (const action of ['cat', 'paste']) {
  test(`${action} preserves Unicode separators without breaking this or a neighboring stream`, async (t) => {
    const app = await linkFixture(t)
    const link = await app.open('one', ['text', 'other'])
    await link.create(app.options('text'))
    await link.create(app.options('other'))
    await app.shell('text')
    const otherShell = await app.shell('other')
    const other = await link.attach('other', () => {})
    const frames: TerminalDown[] = []
    const view = await link.attach('text', frame => frames.push(frame))
    const first = frames[0]
    assert.ok(first?.type === 'screen')
    await view.input({ type: 'processed', sequence: first.sequence })
    if (action === 'cat') {
      writeFileSync(join(app.root, 'text', 'example'), content + '\n')
      await view.input({ type: 'text', text: 'cat example\r' })
    } else {
      await view.input({ type: 'text', text: `print -r -- '${content}'\r` })
    }
    await until(() => frames.filter(frame => frame.type === 'output').map(frame => frame.text).join('').includes(content))
    view.close()
    const restored: TerminalDown[] = []
    await link.attach('text', frame => restored.push(frame))
    const screen = restored[0]
    assert.ok(screen?.type === 'screen' && screen.text.includes('甲\u2028乙'))
    await other.input({ type: 'text', text: 'print -r -- $$ > result\r' })
    await until(() => app.result('other') === String(otherShell.pid))
    assert.deepEqual(app.errors, [])
  })
}

test('a suspended older worker cannot block a new terminal or lose ownership of its ID', async (t) => {
  const app = await linkFixture(t)
  const old = await app.open('old', ['previous'])
  await old.create(app.options('previous'))
  const original = await app.shell('previous')
  old.dispose()
  const worker = await app.control.get('terminal:old')
  assert.ok(worker && signal(worker, 'SIGSTOP'))
  const opening = app.open('new', ['previous', 'fresh'])
  try {
    const link = await Promise.race([opening, delay(4000, null, { ref: false })])
    assert.ok(link, 'current host must not wait for the old handshake')
    const current = await link.create(app.options('fresh'))
    assert.equal(current.state, 'running')
    await app.shell('fresh')
    await assert.rejects(link.create(app.options('previous')), /终端连接已断开/)
    await until(() => app.errors.length > 0)
    assert.deepEqual(link.getSnapshot(), [current])
  } finally {
    assert.ok(signal(worker, 'SIGCONT'))
    await opening
  }
  const link = await opening
  await until(() => link.getSnapshot().length === 2)
  const view = await link.attach('previous', () => {})
  await view.input({ type: 'text', text: 'print -r -- $$ > result\r' })
  await until(() => app.result('previous') === String(original.pid))
  assert.ok(alive(original))
})
