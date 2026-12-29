import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseShortcut } from '../src/extensions.ts'
import { layoutOf, DEFAULT_BAR_LAYOUT } from '../src/bar-layout.ts'

test('withdrawn extension bars survive in the document, but arbitrary core names are rejected', () => {
  const layout = { ...DEFAULT_BAR_LAYOUT, left: { start: ['oa:user.notes.action'], end: [] } }
  assert.deepEqual(layoutOf(layout), layout)
  assert.equal(layoutOf({ ...layout, left: { start: ['oa:core.secret'], end: [] } }), undefined)
})

test('plugin shortcuts are explicit and cannot capture plain typing or application close', () => {
  assert.deepEqual(parseShortcut('Primary+Shift+KeyY'), { code: 'KeyY', shift: true, alt: false })
  for (const value of ['KeyY', 'Shift+KeyY', 'Primary+KeyW', 'Primary+Primary+KeyW', 'Primary+Shift+Escape']) {
    assert.equal(parseShortcut(value), undefined)
  }
})
