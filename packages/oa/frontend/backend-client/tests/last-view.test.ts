import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, type LayoutView } from '@openatelier/contracts-backend'
import { LastView } from '../src/last-view.ts'

const first: LayoutView = {
  selected: 'a', canvases: { a: { camera: { x: 4, y: 3, zoom: 1 }, hidden: true, focus: 'c' } },
  cards: { c: { selected: 't', z: 3 } }, reading: { t: { row: 'e/2', offset: -17 } },
}
const second = { ...first, reading: { t: { row: 'e/6', offset: 4.5 } } }
function storage() {
  let saved: LayoutView | null = null
  const calls: LayoutView[][] = []
  return {
    calls,
    async [methods.lastView](...args: [] | [LayoutView]) {
      calls.push(args)
      if (args.length) saved = args[0]
      return saved
    },
  }
}

test('one read at opening, no read on reconnect, and only the last view after a full second of inactivity', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const view = new LastView()
  const api = storage()
  assert.equal(await view.read(api), null)
  view.resume(api)
  view.remember(first)
  t.mock.timers.tick(999)
  view.remember(second)
  view.suspend()
  view.resume(api)
  t.mock.timers.tick(999)
  assert.deepEqual(api.calls, [[]])
  t.mock.timers.tick(1)
  assert.deepEqual(api.calls, [[], [second]])
  assert.deepEqual(await new LastView().read(api), second)
})

test('an offline view waits for reconnect, and explicit flush never writes twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const api = storage()
  const view = new LastView()
  view.remember(first)
  t.mock.timers.tick(1500)
  assert.deepEqual(api.calls, [])
  view.resume(api)
  view.remember(second)
  await view.flush()
  t.mock.timers.tick(1500)
  assert.deepEqual(api.calls, [[first], [second]])
})

test('unreadable views start from the primary canvas, and stale failures cannot replace a more recent save', async () => {
  const view = new LastView()
  const api = storage()
  assert.equal(await view.read({ async [methods.lastView]() { throw new Error('offline') } }), null)
  assert.equal(await view.read({ async [methods.lastView]() { return { ...first, selected: '' } } }), null)
  const pending = Promise.withResolvers<LayoutView>()
  view.resume({ [methods.lastView]: () => pending.promise })
  view.remember(first)
  const old = view.flush()
  view.suspend()
  view.remember(second)
  view.resume(api)
  await view.flush()
  pending.reject(new Error('offline'))
  await old
  view.suspend()
  view.resume(api)
  assert.deepEqual(api.calls, [[second]])
})
