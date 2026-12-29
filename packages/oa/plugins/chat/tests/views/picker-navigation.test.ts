import assert from 'node:assert/strict'
import test from 'node:test'
import { movePicker } from '../../src/client/views/pickers/navigation.ts'
import type { ProviderSnapshotEntry } from '../../src/client/model/choices/catalog.ts'

const a: ProviderSnapshotEntry = { provider: 'a', enabled: true, status: 'ready' }
const disabled = { ...a, enabled: false, provider: 'disabled' }
const loading = { ...a, provider: 'loading', status: 'loading' } as const
const b = { ...a, provider: 'b' }
const first = { id: 'first', label: 'First', provider: 'a' }
const second = { ...first, id: 'second' }
const low = { id: 'low', label: 'Low' }
const high = { id: 'high', label: 'High' }
const rows = {
  cli: [[a], [disabled, loading], [b]], provider: [a, disabled, loading, b],
  model: [first, { ...first, id: 'old', isSelectable: false }, second], thinking: [low, high],
}

test('left and right stop at the edges and never enter an empty thinking column', () => {
  const columns = ['cli', 'provider', 'model', 'thinking'] as const
  for (const [index, column] of columns.entries()) {
    const cursor = { column, index: 0 }
    assert.equal(movePicker(rows, cursor, { key: 'ArrowLeft' })?.column, columns[index - 1] ?? column)
    assert.equal(movePicker(rows, cursor, { key: 'ArrowRight' })?.column, columns[index + 1] ?? column)
  }
  const cursor = { column: 'model', index: 0 } as const
  assert.deepEqual(movePicker({ ...rows, thinking: [] }, cursor, { key: 'ArrowRight' }), cursor)
})

test('up and down skip disabled rows, keep native order, stop at the edge and start at the first usable row', () => {
  for (const column of ['cli', 'provider', 'model', 'thinking'] as const) {
    const start = { column, index: 0 }
    const end = { column, index: rows[column].length - 1 }
    assert.deepEqual(movePicker(rows, start, { key: 'ArrowDown' }), end)
    assert.deepEqual(movePicker(rows, end, { key: 'ArrowUp' }), start)
    assert.deepEqual(movePicker(rows, start, { key: 'ArrowUp' }), start)
    assert.deepEqual(movePicker(rows, end, { key: 'ArrowDown' }), end)
    assert.deepEqual(movePicker(rows, { column, index: -1 }, { key: 'ArrowUp' }), start)
  }
  const cursor = { column: 'provider', index: 1 } as const
  assert.deepEqual(movePicker(rows, cursor, { key: 'ArrowDown' }), { column: 'provider', index: 0 })
  assert.deepEqual(movePicker({ ...rows, provider: [] }, cursor, { key: 'ArrowUp' }), cursor)
})

test('horizontal navigation restores the preview row of the target column, not the source row', () => {
  const cursor = { column: 'provider', index: 3 } as const
  assert.deepEqual(movePicker(rows, cursor, { key: 'ArrowRight' }, { model: 2 }), { column: 'model', index: 2 })
  assert.deepEqual(movePicker(rows, cursor, { key: 'ArrowLeft' }), { column: 'cli', index: -1 })
})

test('composition owns all arrows and nonempty search owns horizontal arrows', () => {
  const cursor = { column: 'model', index: 0 } as const
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    assert.equal(movePicker(rows, cursor, { key, isComposing: true }), null)
  }
  for (const key of ['ArrowLeft', 'ArrowRight']) {
    assert.equal(movePicker(rows, cursor, { key, search: 'm' }), null)
  }
  assert.equal(movePicker(rows, cursor, { key: 'ArrowDown', search: 'm' })?.index, 2)
  assert.equal(movePicker(rows, cursor, { key: 'Enter' }), null)
})
