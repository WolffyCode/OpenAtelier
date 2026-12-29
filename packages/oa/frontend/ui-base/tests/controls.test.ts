import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Shortcuts, matches, nextIndex, projectColorOf, projectColorVar, PROJECT_COLOR_NAMES, theme } from '../src/index.ts'
import { drawings } from '../src/drawings.ts'

test('all project colors have unique tokens and the V2 artwork uses DOM shapes', () => {
  assert.equal(new Set(PROJECT_COLOR_NAMES.map(projectColorVar)).size, 9)
  for (const name of PROJECT_COLOR_NAMES) assert(theme.includes(projectColorVar(name).slice(4, -1) + ':'))
  assert.equal(projectColorOf('constructor'), 'purple')
  for (const [grid, , paths] of Object.values(drawings)) {
    assert(grid > 0 && paths.length > 0)
    for (const [tag] of paths) assert.match(tag, /^(path|rect|circle|g|line|ellipse|polyline|polygon)$/)
  }
})

test('selection skips unavailable menu commands in either direction', () => {
  assert.equal(nextIndex([false, true, false, true], 3, 1), 1)
  assert.equal(nextIndex([false, true, false, true], 1, -1), 3)
  assert.equal(nextIndex([false, false], 0, -1), -1)
  assert.equal(nextIndex([], 0, 1), -1)
})

test('platform modifiers are exact and editable text, IME and earlier handlers take priority', () => {
  const keys = new Shortcuts(true)
  const key = { code: 'ArrowRight', shift: true }
  let count = 0
  const command = { id: 'oa:test.pan', key, run() { count++ } } as const
  const remove = keys.register(command)
  assert.throws(() => keys.register({ ...command, id: 'oa:test.other' }))
  const event = { code: key.code, shiftKey: true, altKey: false, metaKey: true, ctrlKey: false, preventDefault() {} }
  assert(!matches(event, key, false))
  assert(matches({ ...event, metaKey: false, ctrlKey: true }, key, false))
  assert(!matches({ ...event, altKey: true }, key, true))
  keys.dispatch(event as KeyboardEvent, true)
  keys.dispatch({ ...event, isComposing: true } as KeyboardEvent, false)
  keys.dispatch({ ...event, defaultPrevented: true } as KeyboardEvent, false)
  keys.dispatch(event as KeyboardEvent, false)
  remove()
  keys.dispatch(event as KeyboardEvent, false)
  assert.equal(count, 1)
})

test('a reserved chord still prevents reload during composition or a modal without running the command', () => {
  const keys = new Shortcuts(true)
  let count = 0
  keys.register({ id: 'oa:test.reopen', key: { code: 'KeyR', shift: true }, reserve: true, editing: true, run() { count++ } })
  function press(input: Partial<KeyboardEvent>, modal = false) {
    let prevented = false
    const event = { code: 'KeyR', shiftKey: true, altKey: false, metaKey: true, ctrlKey: false,
      preventDefault() { prevented = true }, ...input }
    keys.dispatch(event as KeyboardEvent, true, modal)
    return prevented
  }
  assert.equal(press({ isComposing: true }), true)
  assert.equal(press({ keyCode: 229 }), true)
  assert.equal(press({}, true), true)
  assert.equal(press({ repeat: true }), true)
  assert.equal(press({ shiftKey: false }, true), false)
  assert.equal(press({ altKey: true }, true), false)
  assert.equal(count, 0)
  assert.equal(press({}), true)
  assert.equal(count, 1)
})
