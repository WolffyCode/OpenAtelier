import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commands } from '../src/commands.ts'

for (const client of [false, true]) {
  test(`${client ? 'client' : 'browser'} commands share one set of bindings with search and menus`, (t) => {
    t.mock.getter(navigator, 'platform', () => 'MacIntel')
    t.mock.getter(navigator, 'userAgent', () => client ? 'Browser OpenAtelierClient' : 'Browser')
    const page = new EventTarget()
    let modal = false
    const panel = { querySelector: () => null, querySelectorAll: () => modal ? [{ dataset: {} }] : [] }
    Object.assign(globalThis, { window: page, document: panel, HTMLElement: class {} })
    t.after(() => {
      for (const key of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, key)
    })
    const invoked: string[] = []
    const keys = commands({
      invoke: name => invoked.push(name), create() {}, remove() {}, select() {}, search() {}, newChat() {},
      history() {}, toggle() {}, settings() {},
    })
    function press(code: string, shiftKey: boolean, altKey: boolean, isComposing = false) {
      const event = Object.assign(new Event('keydown', { cancelable: true }), {
        code, metaKey: true, ctrlKey: false, shiftKey, altKey, isComposing,
      })
      page.dispatchEvent(event)
      return event.defaultPrevented
    }
    assert.equal(keys.actions.some(item => item.id === 'oa:card.close'), false)
    // The canvas mode is changed in the settings only.
    assert.deepEqual(keys.actions.filter(item => ['无限画布', '向右扩展', '向下扩展', '固定一屏'].includes(item.label)), [])
    for (const [id, letter, name, alt] of [
      ['oa:tab.close', 'W', 'closeTab', !client], ['oa:tab.new', 'T', 'newTab', !client],
      ['oa:card.reopen', 'R', 'reopenCard', false], ['oa:card.new', 'D', 'newCard', false],
    ] as const) {
      const hint = (alt ? '⌥' : '') + '⇧⌘' + letter
      assert.deepEqual(keys.actions.filter(item => item.id === id).map(item => item.hint), [hint])
      assert.equal(press('Key' + letter, true, alt), true)
      assert.equal(press('Key' + letter, true, !alt), false)
      if (letter === 'R' || letter === 'D') assert.equal(press('Key' + letter, false, false), false)
      assert.equal(press('Key' + letter, false, true), false)
      assert.deepEqual(invoked.splice(0), [name])
    }
    modal = true
    for (const code of ['KeyW', 'KeyT', 'KeyN']) assert.equal(press(code, false, false), client)
    assert.equal(press('KeyR', true, false), true)
    assert.equal(press('KeyW', true, !client), false)
    modal = false
    assert.equal(press('KeyR', true, false, true), true)
    assert.deepEqual(invoked, [])
    keys.dispose()
    for (const code of ['KeyW', 'KeyT', 'KeyN']) assert.equal(press(code, false, false), false)
    assert.equal(press('KeyR', true, false), false)
    assert.equal(press('KeyD', true, false), false)
    assert.deepEqual(invoked, [])
  })
}
