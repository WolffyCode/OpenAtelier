import assert from 'node:assert/strict'
import { test } from 'node:test'
import { terminalApis } from '@openatelier/contracts-backend'
import { acceptsPoint, parseManifest } from '@openatelier/contracts-plugin'
import { terminalManifest, terminalPoints } from '../../src/manifest.ts'

test('the manifest is valid and asks for exactly the permissions of the terminal APIs', () => {
  assert.deepEqual(parseManifest(structuredClone(terminalManifest)), terminalManifest)
  assert.deepEqual(new Set(terminalManifest.permissions), new Set(Object.values(terminalApis).map(api => api.permission)))
})

test('a user plug-in can replace the view and the way a terminal is opened, not the models', () => {
  assert.ok(acceptsPoint(terminalPoints.view, 'view'))
  assert.ok(acceptsPoint(terminalPoints.open, 'action'))
  assert.ok(!acceptsPoint(terminalPoints.model, 'model'))
})
