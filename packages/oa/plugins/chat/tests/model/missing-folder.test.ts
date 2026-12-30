import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import { canSend, createChatModel } from '../../src/client/model/index.ts'
import { bootstrap, fixture, flush, providers, target, waiting } from './fixtures.ts'

test('a missing default folder blocks only creation, preserving text and resuming after a fresh lookup', async (t) => {
  let available = false
  let queries = 0
  const f = fixture({
    [methods.bootstrap]: async () => available ? bootstrap : { ...bootstrap, workspace: null, defaultDirectory: '/Volumes/Example/Project' },
    [methods.providers]: async () => { queries++; return providers },
  })
  const model = createChatModel()
  t.after(() => model.dispose())
  await model.connect(f.api)
  const state = model.getSnapshot
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(state().session.bootstrap?.workspace, null)
  assert.equal(state().session.bootstrap?.defaultDirectory, '/Volumes/Example/Project')
  assert.equal(state().session.error, null)
  model.commands.composer.setText('kept draft')
  assert.equal(canSend(state()), false)
  await model.commands.composer.send()
  assert.equal(f.creates.length, 0)
  assert.equal(queries, 0)
  available = true
  await model.commands.session.refresh()
  assert.equal(state().composer.text, 'kept draft')
  assert.equal(queries, 1)
  assert.ok(canSend(state()))
  await model.commands.composer.send()
  assert.equal(f.creates.length, 1)
  assert.equal(f.creates[0]?.config?.cwd, bootstrap.workspace!.cwd)
  assert.equal(f.creates[0]?.initialPrompt, 'kept draft')
})

test('an existing conversation retains its reader and can send without a default folder', async (t) => {
  const f = fixture({ [methods.bootstrap]: async () => ({ ...bootstrap, workspace: null, defaultDirectory: '/Volumes/Example/Project' }) })
  const model = createChatModel({ target })
  t.after(() => model.dispose())
  await model.connect(f.api)
  assert.equal(model.getSnapshot().session.agent?.id, target.agentId)
  assert.equal(f.feeds.length, 1)
  model.commands.composer.setText('follow up')
  await model.commands.composer.send()
  assert.equal(f.sends[0]?.[0], target.agentId)
  assert.equal(f.sends[0]?.[1], 'follow up')
  assert.equal(f.creates.length, 0)
})

for (const typing of [false, true]) {
  test(`a rejected first submission requires a fresh directory check, keeping both drafts (typing=${typing})`, async (t) => {
    const attempt = Promise.withResolvers<never>()
    const f = fixture()
    let calls = 0
    const model = createChatModel()
    t.after(() => model.dispose())
    const create = f.handlers[methods.create]
    Object.assign(f.handlers, {
      [methods.workspaces]: async () => ({ requestId: 'w', entries: [], emptyProjects: [],
        pageInfo: { nextCursor: null, prevCursor: null, hasMore: false } }),
      [methods.create]: (...args: Parameters<typeof create>) => ++calls === 1 ? attempt.promise : create(...args),
    })
    await model.connect(f.api)
    const { composer, session } = model.commands
    const original = '  first\n'
    composer.setText(original)
    const sending = composer.send()
    if (typing) composer.setText('second')
    const failure = Object.assign(new Error('not inferred from text'), {
      code: 'oa:error.workspace-changed', defaultDirectory: '/Volumes/Example/Project',
    })
    attempt.reject(failure)
    await sending
    const state = model.getSnapshot
    assert.equal(state().session.bootstrap?.workspace, null)
    assert.equal(state().session.bootstrap?.defaultDirectory, failure.defaultDirectory)
    assert.deepEqual(waiting(state()), typing ? ['first'] : [])
    assert.equal(state().composer.text, typing ? 'second' : original)
    assert.equal(canSend(state()), false)
    await composer.send()
    await composer.retryInitial()
    assert.equal(calls, 1)
    // Another folder is not held back by the one that is gone.
    model.commands.choices.setSource?.({ kind: 'directory', path: '/elsewhere' })
    await flush()
    assert.ok(canSend(state()))
    model.commands.choices.setSource?.({ kind: 'directory', path: bootstrap.workspace!.cwd })
    await flush()
    assert.equal(canSend(state()), false)
    await session.refresh()
    assert.ok(canSend(state()))
    assert.equal(calls, 1)
    if (typing) await composer.retryInitial()
    else await composer.send()
    assert.deepEqual(f.creates.map(item => item.initialPrompt), ['first'])
    assert.equal(state().composer.text, typing ? 'second' : '')
    assert.equal(calls, 2)
  })
}
