/** Exercise the runtime license check on a small lock and installed tree. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dump } from 'js-yaml'
import { checkRuntimeLicenses, lineClosure } from './check-runtime-licenses.ts'

const lock = dump({
  importers: {
    'packages/oa/paseo-runtime': {
      dependencies: {
        'line-direct': { version: '1.0.0' },
        '@openatelier/identity': { version: 'link:../identity' },
        '@deepseek-ai/dsh-brand': { version: 'link:../../util/brand' },
      },
      devDependencies: { 'dev-only': { version: '1.0.0' } },
    },
    'packages/oa/identity': { dependencies: { 'line-linked': { version: '1.0.0' } } },
    'packages/util/brand': { dependencies: { 'baseline-only': { version: '1.0.0' } } },
  },
  snapshots: {
    'line-direct@1.0.0': { dependencies: { 'line-transitive': '2.0.0' } },
    'line-transitive@2.0.0': {},
    'line-linked@1.0.0': {},
    'baseline-only@1.0.0': {},
    'dev-only@1.0.0': {},
  },
})

function install(modules: string, name: string, license: string, withLicenseFile = true): void {
  const directory = join(modules, name)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }))
  if (withLicenseFile) writeFileSync(join(directory, 'LICENSE'), 'text')
}

test('the line closure follows the line packages and their links, not DSH workspace packages or development tools', () => {
  assert.deepEqual([...lineClosure(lock)].sort(), ['line-direct', 'line-linked', 'line-transitive'])
})

test('only line packages outside the notices policy fail; the baseline and missing license files are reported', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'oa-licenses-'))
  context.after(() => { rmSync(root, { recursive: true, force: true }) })
  const modules = join(root, 'node_modules')
  install(modules, 'line-direct', 'MIT')
  install(modules, 'line-transitive', 'GPL-3.0-only')
  install(modules, 'line-linked', 'Apache-2.0', false)
  install(modules, 'baseline-only', 'LGPL-3.0-or-later', false)
  install(modules, '@deepseek-ai/libreoffice-kit', 'MPL-2.0')
  install(join(modules, 'line-direct', 'node_modules'), 'argparse', 'Python-2.0')
  const result = checkRuntimeLicenses(modules, lineClosure(lock))
  assert.equal(result.packages, 6)
  assert.deepEqual(result.failures, ['line-transitive@1.0.0 (GPL-3.0-only)'])
  assert.deepEqual(result.report.refusedBaseline, ['baseline-only@1.0.0 (LGPL-3.0-or-later)'])
  assert.deepEqual(result.report.withoutLicenseFile, { line: ['line-linked@1.0.0'], baseline: ['baseline-only@1.0.0'] })
})

test('the line closure in the source lock reaches the Paseo packages', () => {
  const closure = lineClosure(readFileSync('pnpm-lock.yaml', 'utf8'))
  for (const name of ['@getpaseo/cli', '@getpaseo/server', '@getpaseo/client', '@anthropic-ai/claude-agent-sdk', 'zod']) assert.ok(closure.has(name), name)
})
