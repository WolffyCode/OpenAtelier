import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelForView } from '../src/view.ts'

function mount<T extends object>(model: T) {
  const life = new AbortController()
  let failures = 0
  const fail = () => { failures++; life.abort() }
  const view = modelForView(model, Object.keys(model), life.signal, fail, false)
  return { view, dispose: () => life.abort(), failures: () => failures }
}

for (const asynchronous of [false, true]) {
  const error = new Error('failed callback')
  const fail = () => {
    if (asynchronous) return Promise.reject(error)
    throw error
  }

  test(`a failed chat subscription leaves the other chat live (async: ${asynchronous})`, async () => {
    const listeners = new Set<() => void>()
    const chat = { subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    } }
    const first = mount(chat)
    const second = mount(chat)
    let updates = 0
    first.view.subscribe!(fail)
    second.view.subscribe!(() => updates++)
    for (const update of listeners) update()
    await Promise.resolve()
    assert.equal(listeners.size, 1)
    for (const update of listeners) update()
    assert.deepEqual([first.failures(), second.failures(), updates], [1, 0, 2])
    second.dispose()
    assert.equal(listeners.size, 0)
  })

  test(`callback failures in command groups revoke only the caller (async: ${asynchronous})`, async () => {
    const model = { commands: { bind: (callbacks: { draw(): unknown }) => callbacks } }
    const first = mount(model)
    const second = mount(model)
    const broken = first.view.commands!.bind(Object.freeze({ draw: fail }))
    const live = second.view.commands!.bind({ draw: () => 'ok' })
    const result = broken.draw()
    if (asynchronous) await assert.rejects(result as Promise<unknown>, error)
    else assert.equal(result, undefined)
    assert.equal(broken.draw(), undefined)
    assert.equal(live.draw(), 'ok')
    assert.deepEqual([first.failures(), second.failures()], [1, 0])
  })
}

test('commands keep callback identity for removal, forward the original promise and stop on disposal', () => {
  const listeners = new Set<() => void>()
  const model = { add: (f: () => void) => listeners.add(f), remove: (f: () => void) => listeners.delete(f),
    keep: <T>(value: T) => value }
  const { view, dispose } = mount(model)
  const original = Promise.resolve(true)
  let calls = 0
  const callback = () => { calls++; return original }
  view.add!(callback)
  const saved = view.keep!(callback)
  assert.notEqual(saved, callback)
  assert.equal(listeners.has(saved), true)
  view.remove!(callback)
  assert.equal(listeners.size, 0)
  assert.equal(saved(), original)
  dispose()
  saved()
  assert.equal(calls, 1)
})

test('prototype methods keep their receiver, frame identity and promise, even on a frozen viewer', () => {
  const { view, dispose } = mount({ keep: <T>(value: T) => value })
  const promise = Promise.resolve(true)
  const frame = { text: 'data' }
  class Viewer {
    #frames: object[] = []
    write(item: object) { this.#frames.push(item); return promise }
    first() { return this.#frames[0] }
  }
  const original = Object.freeze(new Viewer())
  const callbacks = view.keep!(original)
  assert.equal(callbacks, view.keep!(original))
  assert.equal(callbacks.write(frame), promise)
  assert.equal(original.first(), frame)
  dispose()
  assert.equal(callbacks.first(), undefined)
})

test('ordinary data is not wrapped or read through accessors', () => {
  const { view } = mount({ keep: <T>(value: T) => value })
  for (const value of [null, 'text', 9, false, [1, 2], new Uint8Array(8), Object.freeze({ value: 1 }),
    { get value() { return assert.fail('unexpected read') } }]) assert.equal(view.keep!(value), value)
})

test('a synchronous first update can revoke a view before the unsubscriber is returned', () => {
  let stopped = 0
  const chat = mount({ subscribe(update: () => void) {
    update()
    return () => { stopped++ }
  } })
  const off = chat.view.subscribe!(() => { throw new Error('draft failed') })
  assert.equal(stopped, 1)
  off()
  assert.equal(stopped, 1)
})

test('two views can share a function but its failure belongs to the view that called it', async () => {
  const model = { keep: (fn: () => Promise<void>) => fn }
  const first = mount(model)
  const second = mount(model)
  const fn = async () => { throw new Error('failed') }
  const one = first.view.keep!(fn)
  const two = second.view.keep!(fn)
  assert.notEqual(one, two)
  await assert.rejects(one(), /failed/)
  assert.deepEqual([first.failures(), second.failures()], [1, 0])
  await assert.rejects(two(), /failed/)
  assert.equal(second.failures(), 1)
})

test('one function subscribed twice keeps the second subscription when the first is given up', () => {
  const listeners = new Set<() => void>()
  const { view } = mount({ subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  } })
  let updates = 0
  const listener = () => { updates++ }
  const first = view.subscribe!(listener)
  const second = view.subscribe!(listener)
  assert.equal(listeners.size, 2)
  first()
  for (const update of listeners) update()
  assert.equal(updates, 1)
  second()
  assert.equal(listeners.size, 0)
})
