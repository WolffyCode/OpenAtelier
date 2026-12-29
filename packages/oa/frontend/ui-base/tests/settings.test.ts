import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numberValue } from '../src/settings.ts'
import { menuPlacement } from '../src/dom.ts'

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

test('nearest valid step is stable at decimal ties and non-aligned upper bounds', () => {
  const decimal = { min: 0, max: 1, step: 0.1 }
  assert.deepEqual(['0.15', '0.25', '0.35', '0.45'].map(text => numberValue(text, 0, decimal)), [0.2, 0.3, 0.4, 0.5])
  assert.equal(numberValue('1.15', 1, { min: 1, max: 2, step: 0.1 }), 1.2)
  assert.equal(numberValue('-0.15', 0, { min: -1, max: 1, step: 0.1 }), -0.1)
  assert.equal(numberValue('0.149', 0, decimal), 0.1)
  assert.equal(numberValue('99', 0, { min: 0, max: 7, step: 3 }), 6)
  assert.equal(numberValue('5', 0, { min: 0, max: 5, step: 2 }), 4)
  assert.equal(numberValue('6', 0, { min: 0, max: 7, step: 3 }, 1), 6)
  assert.equal(numberValue('0.3', 0, { min: 0, max: 0.3, step: 0.1 }), 0.3)
})

test('the buttons can move by more than the accuracy of a typed number', () => {
  const lines = { min: 1000, max: 50_000, jump: 1000 }
  assert.equal(numberValue('12345', 10_000, lines), 12345)
  assert.equal(numberValue('12345', 10_000, lines, 1), 13345)
  assert.equal(numberValue('1500', 10_000, lines, -1), 1000)
  assert.equal(numberValue('49500', 10_000, lines, 1), 50_000)
  assert.equal(numberValue('0.5', 0, { min: 0, max: 2, step: 0.1, jump: 0.5 }, 1), 1)
})
