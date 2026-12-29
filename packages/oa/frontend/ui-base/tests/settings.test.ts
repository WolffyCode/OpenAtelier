import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numberValue } from '../src/settings.ts'
import { menuPlacement } from '../src/popups.ts'

test('numeric editing keeps a valid committed value, bounds steps and respects decimal precision', () => {
  const limits = { min: 0, max: 2, step: 0.1 }
  assert.equal(numberValue('', 1, limits), 1)
  assert.equal(numberValue('bad', 1, limits), 1)
  assert.equal(numberValue('1.2', 1, limits), 1.2)
  assert.equal(numberValue('25', 1, limits), 2)
  assert.equal(numberValue('-1', 1, limits), 0)
  assert.equal(numberValue('0.2', 1, limits, 1), 0.3)
  assert.equal(numberValue('2', 1, limits, 1), 2)
  assert.equal(numberValue('0', 1, limits, -1), 0)
})

test('a choice menu fits below, flips above or scrolls on the larger side', () => {
  assert.deepEqual(menuPlacement({ top: 30, bottom: 62 }, 200, 500), { y: 66, maxHeight: 426 })
  assert.deepEqual(menuPlacement({ top: 400, bottom: 432 }, 200, 500), { y: 196, maxHeight: 388 })
  assert.deepEqual(menuPlacement({ top: 330, bottom: 362 }, 1500, 500), { y: 8, maxHeight: 318 })
  assert.deepEqual(menuPlacement({ top: 70, bottom: 102 }, 1500, 500), { y: 106, maxHeight: 386 })
})
