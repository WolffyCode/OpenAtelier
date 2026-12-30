import assert from 'node:assert/strict'
import { mock, test, type TestContext } from 'node:test'
import { terminalApis } from '@openatelier/contracts-backend'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { Terminals } from '../../src/client/model/index.ts'
import { FakeBackend, FakeViewer, FakeWindow, info, settle, tab } from '../backend.ts'

const { attach, create, rename } = terminalApis

function open(t: TestContext, tabs: TabRecord[] = [tab('one')]) {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const backend = new FakeBackend()
  const page = new FakeWindow()
  const pool = new Terminals(backend.api, page)
  pool.reconcile(tabs)
  const model = pool.model(tab('one'))!
  /** Show the tab at a size, as its view does. */
  function show() {
    const viewer = new FakeViewer()
    model.commands.resize(100, 30)
    return { viewer, hide: model.attach(viewer) }
  }
  async function wait(ms: number) { mock.timers.tick(ms); await settle() }
  return { backend, page, pool, model, show, wait }
}

test('a shown tab without a terminal starts one where it was, at the size of its view, and attaches', async (t) => {
  const { backend, show } = open(t, [tab('one', { name: '我的', state: { cwd: '/work', shell: '/bin/bash' } })])
  const { viewer } = show()
  await settle()
  assert.deepEqual(backend.calls, [])
  await backend.list([])
  assert.deepEqual(backend.callsOf(create), [{ id: 'one', cwd: '/work', shell: '/bin/bash', title: '我的', cols: 100, rows: 30 }])
  assert.equal(backend.attached.length, 1)
  backend.last.push({ type: 'screen', sequence: 1, cols: 100, rows: 30, text: 'hi' })
  backend.last.push({ type: 'size', cols: 90, rows: 20, mine: false })
  backend.last.push({ type: 'output', sequence: 2, text: 'more' })
  await settle()
  assert.deepEqual(viewer.drawn, ['screen 100x30 hi', 'size 90x20', 'output more'])
  assert.deepEqual(backend.last.sent, [{ type: 'size', cols: 100, rows: 30 },
    { type: 'processed', sequence: 1 }, { type: 'processed', sequence: 2 }])
})

// Let Node report any unhandled rejection from the detached acknowledgement before this test finishes.
async function checkRejections() { await new Promise(resolve => setImmediate(resolve)) }

test('a failed drawing sends no receipt and leaves no unhandled rejection', async (t) => {
  const { backend, show } = open(t)
  await backend.list([info('one')])
  const { viewer } = show()
  await settle()
  viewer.output = async () => { throw new Error('drawing failed') }
  backend.last.push({ type: 'output', sequence: 1, text: 'one' })
  await checkRejections()
  assert.deepEqual(backend.last.sent, [{ type: 'size', cols: 100, rows: 30 }])
})

test('a stream closed before its reader sees the end refuses the last receipt without an unhandled rejection', async (t) => {
  const { backend, show } = open(t)
  await backend.list([info('one')])
  const { viewer } = show()
  await settle()
  const drawing = Promise.withResolvers<boolean>()
  viewer.output = () => drawing.promise
  backend.last.push({ type: 'output', sequence: 2, text: 'last' })
  await settle()
  drawing.resolve(true)
  backend.last.end()
  await checkRejections()
  assert.deepEqual(backend.last.refused, [{ type: 'processed', sequence: 2 }])
  assert.deepEqual(backend.last.sent, [{ type: 'size', cols: 100, rows: 30 }])
})

test('nothing starts for a hidden tab, before a size is known, or while the roster is unknown', async (t) => {
  const { backend, model } = open(t)
  await backend.list([])
  assert.equal(backend.calls.length, 0)
  model.attach(new FakeViewer())
  await settle()
  assert.equal(backend.calls.length, 0)
  await backend.list(null)
  model.commands.resize(100, 30)
  await settle()
  assert.equal(backend.calls.length, 0)
  await backend.list([])
  assert.equal(backend.callsOf(create).length, 1)
})

test('a running terminal is attached, not started, and hiding it keeps it', async (t) => {
  const { backend, page, show } = open(t)
  await backend.list([info('one')])
  const { hide } = show()
  await settle()
  assert.deepEqual([backend.calls.length, backend.attached.length], [0, 1])
  hide()
  assert.equal(backend.last.isReleased, true)
  await settle()
  assert.deepEqual(page.closed, [])
  show()
  await settle()
  assert.equal(backend.attached.length, 2)
})

test('after a lost connection the next reconcile subscribes again and attaches, with the focus, without a new shell', async (t) => {
  const { backend, page, pool, model, show, wait } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  model.commands.enter()
  backend.last.end('oa:error.offline')
  await backend.loseRoster('oa:error.offline')
  model.commands.text('typed while away')
  await wait(60_000)
  assert.deepEqual([backend.subscriptions, backend.attached.length], [1, 1])
  pool.reconcile([tab('one')])
  await settle()
  assert.deepEqual([backend.subscriptions, backend.attached.length], [2, 1])
  await backend.list([info('one')])
  assert.deepEqual(backend.last.sent, [{ type: 'size', cols: 100, rows: 30 }, { type: 'enter' }])
  assert.deepEqual([backend.calls.length, page.closed.length], [0, 0])
})

test('pointing at a terminal takes its size back from a window that entered it meanwhile, without a change of focus', async (t) => {
  const { backend, model, show } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  const { sent } = backend.last
  model.commands.point()
  model.commands.enter()
  backend.last.push({ type: 'size', cols: 100, rows: 30, mine: true })
  await settle()
  model.commands.point()
  assert.deepEqual(sent.slice(1), [{ type: 'enter' }])
  backend.last.push({ type: 'size', cols: 200, rows: 50, mine: false })
  await settle()
  model.commands.point()
  assert.deepEqual(sent.slice(1), [{ type: 'enter' }, { type: 'enter' }])
})

test('a roster lost on a live connection is subscribed again after 1.5 s', async (t) => {
  const { backend, wait } = open(t)
  await backend.loseRoster('oa:error.unavailable')
  await wait(1499)
  assert.equal(backend.subscriptions, 1)
  await wait(1)
  assert.equal(backend.subscriptions, 2)
})

test('a stream lost while the terminal is listed is attached again after 1.5 s', async (t) => {
  const { backend, show, wait } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  backend.last.end('oa:error.unavailable')
  await settle()
  await backend.list([info('one', { cwd: '/elsewhere' })])
  assert.equal(backend.attached.length, 1)
  await wait(1500)
  assert.deepEqual([backend.attached.length, backend.calls.length], [2, 0])
})

test('a terminal gone with its process starts again as soon as the roster says so', async (t) => {
  const { backend, page, show } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  backend.last.end('oa:error.unavailable')
  await settle()
  await backend.list(null)
  assert.equal(backend.calls.length, 0)
  await backend.list([])
  assert.deepEqual([backend.callsOf(create).length, backend.attached.length, page.closed.length], [1, 2, 0])
})

test('a refused start is repeated after 1.5 s, once', async (t) => {
  const { backend, show, wait } = open(t)
  backend.refused.set(create.id, 'oa:error.unavailable')
  await backend.list([])
  show()
  await settle()
  backend.refused.clear()
  await backend.list([info('other')])
  assert.equal(backend.calls.length, 0)
  await wait(1500)
  assert.deepEqual([backend.callsOf(create).length, backend.attached.length], [1, 1])
})

test('an ended program closes its tab, shown or not', async (t) => {
  const { backend, page, show, wait } = open(t, [tab('one'), tab('two')])
  await backend.list([info('one'), info('two')])
  show()
  await settle()
  backend.last.push({ type: 'size', cols: 100, rows: 30, mine: true })
  await settle()
  await backend.list([info('one'), info('two', { state: 'ended' })])
  await wait(0)
  assert.deepEqual(page.closed, ['two'])
  backend.last.end()
  await settle()
  await wait(0)
  assert.deepEqual(page.closed, ['two', 'one'])
  assert.equal(backend.callsOf(create).length, 0)
})

test('the window entered last closes the tab; another one waits for it and then closes what is left', async (t) => {
  const { backend, page, pool, show, wait } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  backend.last.push({ type: 'size', cols: 100, rows: 30, mine: false })
  await settle()
  backend.last.end()
  await settle()
  await wait(999)
  assert.deepEqual(page.closed, [])
  await wait(1)
  assert.deepEqual(page.closed, ['one'])
  pool.reconcile([])
  await wait(5000)
  assert.deepEqual(page.closed, ['one'])
})

test('a tab the other window closed in time is not closed twice, and starts nothing', async (t) => {
  const { backend, page, pool, show, wait } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  backend.last.end()
  await backend.list([])
  pool.reconcile([])
  await wait(5000)
  assert.deepEqual([page.closed.length, backend.calls.length], [0, 0])
})

test('a shell that could not start keeps its tab and its reason, and is shown again after hiding', async (t) => {
  const { backend, page, show, wait } = open(t)
  const failed = info('one', { state: 'failed', exitCode: 1 })
  await backend.list([failed])
  const { hide } = show()
  await settle()
  backend.last.push({ type: 'screen', sequence: 1, cols: 100, rows: 30, text: 'no such shell' })
  backend.last.end('oa:error.internal')
  await settle()
  await backend.list([{ ...failed, attention: true }])
  await wait(10_000)
  assert.deepEqual([backend.attached.length, backend.calls.length, page.closed.length], [1, 0, 0])
  hide()
  show()
  await settle()
  assert.equal(backend.attached.length, 2)
})

test('titles and the orange dot are reported on every reconcile and roster, hidden tabs included', async (t) => {
  const { backend, page, pool } = open(t, [tab('one'), tab('two', { state: { cwd: '/work/api' } })])
  assert.deepEqual([...page.statuses.values()], [['终端', ''], ['api', '']])
  await backend.list([info('one', { title: '会话', attention: true }), info('two', { title: 'npm run dev' })])
  assert.deepEqual([...page.statuses.values()], [['会话', '要你看'], ['npm run dev', '']])
  page.statuses.clear()
  pool.reconcile([tab('one'), tab('two')])
  assert.deepEqual([...page.statuses.values()], [['会话', '要你看'], ['npm run dev', '']])
})

test('a new tab name is sent once, a failed one with the next roster', async (t) => {
  const { backend, pool } = open(t)
  await backend.list([info('one')])
  pool.reconcile([tab('one', { name: '甲' })])
  pool.reconcile([tab('one', { name: '甲' })])
  await settle()
  assert.deepEqual(backend.callsOf(rename), [{ id: 'one', title: '甲' }])
  backend.refused.set(rename.id, 'oa:error.unavailable')
  pool.reconcile([tab('one')])
  await settle()
  backend.refused.clear()
  await backend.list([info('one', { title: 'x' })])
  assert.deepEqual(backend.callsOf(rename), [{ id: 'one', title: '甲' }, { id: 'one', title: '' }])
})

test('only the window entered last stores the directory, beside the font size', async (t) => {
  const { backend, page, show } = open(t, [tab('one', { state: { cwd: '/a', fontSize: 14 } })])
  await backend.list([info('one', { cwd: '/a' })])
  show()
  await settle()
  await backend.list([info('one', { cwd: '/b' })])
  assert.deepEqual(page.patches, [])
  backend.last.push({ type: 'size', cols: 100, rows: 30, mine: true })
  await settle()
  await backend.list([info('one', { cwd: '/c' })])
  await backend.list([info('one', { cwd: '/c', title: 'y' })])
  assert.deepEqual(page.patches, [{ state: { cwd: '/c', fontSize: 14 } }])
})

test('the font size of a tab is stored, told to its views and given up for the default', async (t) => {
  const { page, pool, model } = open(t, [tab('one', { state: { cwd: '/a' } })])
  let changes = 0
  model.subscribe(() => { changes++ })
  model.commands.setFontSize(15)
  assert.deepEqual([model.getSnapshot().fontSize, page.patches.at(-1)], [15, { state: { cwd: '/a', fontSize: 15 } }])
  model.commands.setFontSize(null)
  assert.deepEqual([model.getSnapshot().fontSize, page.patches.at(-1)], [12, { state: { cwd: '/a' } }])
  pool.reconcile([tab('one', { state: { cwd: '/a', fontSize: 20 } })])
  assert.deepEqual([model.getSnapshot().fontSize, changes, page.patches.length], [20, 3, 2])
})

test('a reconcile changes no tab while it runs', async (t) => {
  const { backend, page, pool, show, wait } = open(t, [tab('one', { state: { cwd: '/a' } })])
  await backend.list([info('one', { cwd: '/a' }), info('two', { state: 'ended' })])
  show()
  await settle()
  backend.last.push({ type: 'size', cols: 100, rows: 30, mine: true })
  await settle()
  pool.reconcile([tab('one', { state: { cwd: '/written/elsewhere' } }), tab('two')])
  assert.deepEqual([page.patches, page.closed], [[], []])
  await wait(0)
  assert.deepEqual([page.patches, page.closed], [[], ['two']])
})

test('a terminal dropped from the roster before its stream ends starts again at once', async (t) => {
  const { backend, show } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  await backend.list([])
  assert.equal(backend.calls.length, 0)
  backend.last.end('oa:error.unavailable')
  await settle()
  assert.deepEqual([backend.callsOf(create).length, backend.attached.length], [1, 2])
})

test('a closed tab and a disposed pool leave no stream and no timer', async (t) => {
  const { backend, pool, show, wait } = open(t)
  await backend.list([info('one')])
  show()
  await settle()
  pool.reconcile([])
  assert.equal(backend.last.isReleased, true)
  assert.equal(pool.model(tab('one')), undefined)
  pool.dispose()
  await wait(10_000)
  assert.deepEqual([backend.subscriptions, backend.attached.length], [1, 1])
})

test('attach is refused for good only until the catalog comes back', async (t) => {
  const { backend, pool, show, wait } = open(t)
  await backend.list([info('one')])
  backend.refused.set(attach.id, 'oa:error.offline')
  show()
  await wait(60_000)
  assert.equal(backend.attached.length, 0)
  backend.refused.clear()
  pool.reconcile([tab('one')])
  await settle()
  assert.equal(backend.attached.length, 1)
})
