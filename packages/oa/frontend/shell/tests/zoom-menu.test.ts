import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas } from '@openatelier/frontend-canvas'
import { shownPercent, typedPercent } from '../src/zoom-menu.ts'

test('a typed zoom may carry a percent sign and moves to the nearest one allowed', () => {
  const cases = { '75': 75, ' 75% ': 75, '75％': 75, '900': 200, '3': 10, '-5': 10, '12.5': 12.5 }
  for (const [text, percent] of Object.entries(cases)) assert.equal(typedPercent(text), percent, text)
  for (const text of ['', ' ', '%', 'abc', '1e999', '50 60']) assert.equal(typedPercent(text), undefined, text)
})

test('a canvas that cannot zoom shows 100 whatever its last zoom was', () => {
  const canvas = { ...createCanvas('画布'), camera: { x: 0, y: 0, zoom: 0.756 } }
  assert.equal(shownPercent(canvas), 76)
  assert.equal(shownPercent({ ...canvas, mode: 'right' }), 100)
})
