import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import test from 'node:test'
import { verifyInstallation } from '../src/launch.ts'

test('a guard with no readable manifest still detects the replacement of its installation', (t) => {
  const root = mkdtempSync('/tmp/oa-installation-')
  t.after(() => rmSync(root, { recursive: true }))
  const directory = root + '/server'
  mkdirSync(directory)
  const { dev, ino } = lstatSync(directory, { bigint: true })
  const installed = { directory, identity: `${dev}:${ino}` }
  verifyInstallation(installed)
  renameSync(directory, root + '/previous')
  assert.throws(() => verifyInstallation(installed), { code: 'oa:launch.replaced' })
  mkdirSync(directory)
  assert.throws(() => verifyInstallation(installed), { code: 'oa:launch.replaced' })
})
