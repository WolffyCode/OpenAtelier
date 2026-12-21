/** The steps a tab keeps, and the keys that go through them. */
import { expect, it } from 'vitest'
import { editingKey, type EditingKeyEvent } from '../src/client/editing-keys.ts'
import { History, type Step } from '../src/client/history.ts'

const step = (label: string): Step => ({ label, changes: [{ type: 'added', at: { root: '/r', path: label }, mark: '' }] })

it('goes back and forth, and drops what was taken back once something new is done', () => {
  const history = new History()
  history.did(step('a'))
  history.did(step('b'))
  expect(history.take('undo')?.label).toBe('b')
  history.turned('undo', step('b'))
  expect([history.lastDone?.label, history.lastUndone?.label]).toEqual(['a', 'b'])
  history.did({ label: 'nothing', changes: [] })
  expect(history.lastUndone?.label).toBe('b')
  history.did(step('c'))
  expect([history.lastDone?.label, history.lastUndone?.label]).toEqual(['c', undefined])
})

it('keeps fifty steps', () => {
  const history = new History()
  for (let index = 0; index < 60; index++) history.did(step(String(index)))
  const labels: string[] = []
  for (let taken = history.take('undo'); taken !== undefined; taken = history.take('undo')) labels.push(taken.label)
  expect([labels.length, labels.at(-1)]).toEqual([50, '10'])
})

const NO_KEYS: EditingKeyEvent = { code: '', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }

it.each([
  [{ code: 'KeyX' }, 'cut'], [{ code: 'KeyC' }, 'copy'], [{ code: 'KeyV' }, undefined], [{ code: 'KeyV', altKey: true }, 'move-here'],
  [{ code: 'KeyZ' }, 'undo'], [{ code: 'KeyZ', shiftKey: true }, 'redo'], [{ code: 'Backspace' }, 'trash'],
  [{ code: 'Backspace', metaKey: false }, undefined], [{ code: 'KeyC', altKey: true }, undefined], [{ code: 'KeyC', shiftKey: true }, undefined],
  [{ code: 'KeyC', ctrlKey: true }, undefined], [{ code: 'KeyA' }, undefined],
] as const)('reads %j as %s', (event, key) => {
  expect(editingKey({ ...NO_KEYS, ...event })).toBe(key)
})
