/** Exercise the resolution check against the working lock and edited copies of it. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dump, load } from 'js-yaml'
import { resolutionBaseline } from './check-dsh-ledger.ts'
import { checkResolutions } from './check-dsh-resolutions.ts'

const { alpha, reviewed } = resolutionBaseline
const lockText = readFileSync('pnpm-lock.yaml', 'utf8')

interface EditableLock {
  importers: Record<string, Record<string, Record<string, { specifier: string; version: string }>>>
  packages: Record<string, Record<string, unknown>>
}

function edited(change: (lock: EditableLock) => void): string {
  const lock = load(lockText) as EditableLock
  change(lock)
  return dump(lock)
}

test('the working lock keeps the integrated resolutions and the reviewed additions', () => {
  assert.deepEqual(checkResolutions(alpha, reviewed, lockText).problems, [])
})

test('every difference is reported, not only the first', () => {
  const { problems } = checkResolutions(alpha, reviewed, edited((lock) => {
    const cli = lock.importers['apps/cli']!['dependencies']!['commander']!
    cli.version = cli.version + '-drift'
    const canvas = lock.importers['packages/oa/canvas']!['devDependencies']!
    canvas['lodash'] = { specifier: '^4.17.21', version: '4.17.21' }
    lock.packages['chalk@6.0.0'] = { ...lock.packages['chalk@6.0.0'], resolution: { integrity: 'sha512-drift' } }
    const acp = '@agentclientprotocol/sdk@2.15.0'
    lock.packages[acp] = { ...lock.packages[acp], resolution: { integrity: 'sha512-drift' } }
  }))
  assert.deepEqual(problems, [
    'Importer drift in apps/cli',
    'Importer drift in packages/oa/canvas',
    'packages drift in chalk@6.0.0',
    'New packages entry drift in @agentclientprotocol/sdk@2.15.0',
  ])
})

test('a package using vite-tsconfig-paths may only add the root typescript', () => {
  const { problems } = checkResolutions(alpha, reviewed, edited((lock) => {
    lock.importers['packages/oa/canvas']!['devDependencies']!['typescript'] = { specifier: '^5.9.3', version: '5.9.3' }
  }))
  assert.deepEqual(problems, ['packages/oa/canvas typescript differs from the root'])
})

test('the Desktop Host may only add the 0311 packages as workspace links', () => {
  const { problems } = checkResolutions(alpha, reviewed, edited((lock) => {
    const host = lock.importers['apps/desktop-host']!['dependencies']!
    host['@openatelier/paseo-runtime'] = { specifier: '0.1.0', version: '0.1.0' }
    host['lodash'] = { specifier: '^4.17.21', version: '4.17.21' }
  }))
  assert.deepEqual(problems, [
    'Desktop Host dependency @openatelier/paseo-runtime is not the workspace package',
    'Importer drift in apps/desktop-host',
  ])
})

test('the local Host may only add the 0311 types and move dsh-brand to run time', () => {
  const { problems } = checkResolutions(alpha, reviewed, edited((lock) => {
    lock.importers['packages/oa/hosts']!['dependencies']!['lodash'] = { specifier: '^4.17.21', version: '4.17.21' }
  }))
  assert.deepEqual(problems, ['Importer drift in packages/oa/hosts'])
})

test('the reference must be reviewed before the integration and differ from the checked commit', () => {
  assert.throws(() => checkResolutions(alpha, 'HEAD', lockText), /checked commit itself/)
  assert.throws(() => checkResolutions(alpha, alpha, lockText), /already contains/)
})
