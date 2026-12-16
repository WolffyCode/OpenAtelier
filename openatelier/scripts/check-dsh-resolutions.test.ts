/** Exercise the resolution check against the working lock and edited copies of it. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dump, load } from 'js-yaml'
import { git } from './check-dsh-ledger.ts'
import { checkResolutions } from './check-dsh-resolutions.ts'

// The newest integration of alpha-2.0 and the reviewed line it was merged into.
const integration = git('rev-list', '--merges', '--first-parent', '-1', 'HEAD')
const alpha = git('rev-parse', integration + '^2')
const reviewed = git('rev-parse', integration + '^1')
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

test('canvas may only add the root typescript', () => {
  const { problems } = checkResolutions(alpha, reviewed, edited((lock) => {
    lock.importers['packages/oa/canvas']!['devDependencies']!['typescript'] = { specifier: '^5.9.3', version: '5.9.3' }
  }))
  assert.deepEqual(problems, ['Canvas typescript differs from the root'])
})

test('the reference must be reviewed before the integration and differ from the checked commit', () => {
  assert.throws(() => checkResolutions(alpha, 'HEAD', lockText), /checked commit itself/)
  assert.throws(() => checkResolutions(alpha, integration, lockText), /already contains/)
})
