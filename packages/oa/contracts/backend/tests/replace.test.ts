import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateValue } from '@openatelier/contracts-plugin'
import { lifecycleApis, type ApplicationUpdate, type LayoutSaved } from '../src/index.ts'

test('the application requests a save and accepts a receipt for that subscription only', () => {
  const { update, saved } = lifecycleApis
  assert.deepEqual([update.id, update.type, saved.id, saved.type], ['oa:app.update', 'subscribe', 'oa:app.update.saved', 'call'])
  const request: ApplicationUpdate = { state: 'saving', page: 'one' }
  for (const client of [true, false]) validateValue(update.input, { client })
  for (const input of [{}, { client: 'false' }, { client: true, name: '私人画布' }]) {
    assert.throws(() => validateValue(update.input, input))
  }
  validateValue(update.output, null)
  validateValue(update.output, request)
  for (const value of [{ state: 'saving' }, { state: 'unknown', page: 'one' }]) assert.throws(() => validateValue(update.output, value))
  for (const ok of [false, true]) {
    const receipt: LayoutSaved = { page: request.page, saved: ok }
    validateValue(saved.input, receipt)
  }
  validateValue(saved.output, {})
  for (const value of [{ saved: true }, { page: 'one' }, { page: 'one', saved: 1 }]) assert.throws(() => validateValue(saved.input, value))
})
