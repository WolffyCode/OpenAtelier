/** Negative examples for the backend push checks. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkSource, checkTransition, outstanding } from './backend-checks/sources.ts'
import { checkTable, clientTypes } from './backend-checks/table.ts'
import { checkConfig, checkDeployment, checkPlugins } from './backend-checks/plugins.ts'
import { backendRows } from '../../packages/oa/backend-contract/src/rows.ts'
import { omittedMethods } from '../../packages/oa/backend-contract/src/omitted.ts'

const frontend = 'packages/oa/canvas/src/client/test.tsx'
const contract = 'packages/oa/backend-contract/src/example.ts'
const forward = 'packages/oa/backend/src/passthrough/example.ts'
const kernel = 'packages/oa/backend/src/kernel/borrowed.ts'
const old = 'packages/oa/agent-directory-paseo/src/client.ts'
const adapting = { runtime: true, drafts: true, directory: true }
const finished = { runtime: false, drafts: false, directory: false }

function refused(file: string, source: string) {
  const failures = checkSource(file, source, finished)
  assert.ok(failures.some(issue => issue.message.includes(file) && issue.message.includes('请')), source)
}

test('1: checks imports, runtime resolution, dependencies and direct daemon access outside the two owners', () => {
  for (const text of [
    "import type { Client } from '@getpaseo/client'", "export * from '@getpaseo/server'",
    "await import('@getpaseo/cli')", "require.resolve('@getpaseo/protocol')", "const path = 'paseo.pid'",
    'const path = `owner-${home}.sock`', "const owner = 'worker-owner-endpoint.json'",
  ]) refused(frontend, text)
  refused('apps/demo/package.json', '{"devDependencies":{"@getpaseo/client":"*"}}')
  refused('package.json', '{"dependencies":{"alias":"npm:@getpaseo/server"}}')
  refused(contract, "import { type Client, connect } from '@getpaseo/client'")
  refused(contract, "export { run } from '@getpaseo/cli'")
  refused('packages/oa/backend-contract/package.json', '{"dependencies":{"@getpaseo/client":"*"}}')
  for (const file of ['packages/oa/backend/src/index.ts', 'packages/oa/oa-cli/src/index.ts']) {
    assert.deepEqual(checkSource(file, "import '@getpaseo/client'", finished), [])
  }
  assert.deepEqual(checkSource(contract, "import type { A } from '@getpaseo/client'; export type { B } from '@getpaseo/protocol'", finished), [])
})

test('1: values, casts, alternate loaders and module declarations cannot hide a Paseo runtime dependency', () => {
  for (const text of [
    "const name = '@getpaseo/client'; import(name)", "import('@getpaseo/client' as string)",
    "import(useClient ? '@getpaseo/client' : 'other')", "createRequire(import.meta.url)('@getpaseo/client')",
    "vi.importActual('@getpaseo/client')", "declare module '@getpaseo/client' {}",
  ]) refused(frontend, text)
  refused(frontend, "import '@openatelier/backend'")
  refused(frontend, "export * from '../../../backend/src/kernel/index.ts'")
  refused(frontend, "import('@openatelier/backend/kernel')")
  assert.deepEqual(checkSource(frontend, "import remote from '@openatelier/backend/remote'", finished), [])
})

test('1: package inspection and contract comparisons still run after the old runtime and directory are gone', () => {
  const tools = 'apps/desktop/tests/daemon-compiler.spec.ts'
  assert.deepEqual(checkSource(tools, "import '@getpaseo/server'", finished), [])
  for (const name of ['agent-labels', 'contract', 'fixtures']) {
    const file = `packages/oa/backend-contract/tests/${name}.spec.ts`
    assert.deepEqual(checkSource(file, "import '@getpaseo/protocol/messages'", finished), [])
  }
  refused('packages/oa/backend-contract/tests/another.spec.ts', "import '@getpaseo/client'")
})

test('2: rejects mutable module state, timers, disk and database access, not call-local state', () => {
  for (const source of [
    "import { readFile } from 'node:fs/promises'", "const sqlite = require('better-sqlite3')", "import('node:sqlite')",
    "import { setTimeout as sleep } from 'node:timers/promises'", 'globalThis.setInterval(f, 1)', 'AbortSignal.timeout(12)',
    'const values = Object.freeze(new Map())', 'export default new Map()', 'const m = flag ? new Map() : undefined',
    'const table = { cache: new Map() } as const', 'const table = Object.freeze({ cache: new Map() })',
    'let count = 1', 'const cache = new Map()', 'const log = []', 'class Bridge { static queue = [] }',
    'class Cache { static readonly items = new Set() }', "globalThis['setTimeout'](f, 1)",
  ]) refused(forward, source)
  assert.deepEqual(checkSource(forward, 'const names: ReadonlySet<string> = new Set()', finished), [])
  assert.deepEqual(checkSource(forward, 'function call() { let index = 0; return ++index }', finished), [])
})

const types = clientTypes()
test('2: only pass, watch and adapt with declared reasons can enter the interface table', () => {
  for (const row of [{ kind: 'proxy' }, { kind: 'pass', method: 'close', run: () => {} },
    ...[[], [''], ['not-approved']].map(reasons => ({ kind: 'adapt', methods: ['cancelAgent'], reasons }))]) {
    assert.match(checkTable(types, { ...backendRows, bad: row }, omittedMethods).join('\n'), /rows\.ts.*bad.*请/u)
  }
})

test('3: deleting a real row or omission leaves a named public method uncovered', () => {
  assert.deepEqual(checkTable(types, backendRows, omittedMethods), [])
  const { 'chat.cancel': removed, ...rest } = backendRows
  assert.match(checkTable(types, rest, omittedMethods).join('\n'), new RegExp(removed.method, 'u'))
  assert.match(checkTable(types, backendRows, omittedMethods.slice(1)).join('\n'), /ensureConnected/u)
  const overlap = { reason: 'duplicate', methods: [removed.method, 'typo'] }
  const messages = checkTable(types, backendRows, [...omittedMethods, overlap]).join('\n')
  assert.match(messages, /omitted\.ts.*cancelAgent/u)
  assert.match(messages, /omitted\.ts.*typo/u)
})

test('7: the generated kernel config, private server and desktop resources carry only the approved built-in', async () => {
  assert.deepEqual(await checkDeployment(false), [])
})

test('7: disabled registrations and extra bundled directories are not approvals', () => {
  assert.deepEqual(checkConfig({ pluginsEnabled: false }), [])
  assert.match(checkConfig({ plugins: { extra: { enabled: false } } }).join('\n'), /storage\.ts.*extra.*请/u)
  assert.match(checkPlugins('pack.ts', ['worktree-include', 'other']).join('\n'), /pack\.ts.*other.*请/u)
  assert.deepEqual(checkPlugins('pack.ts', ['worktree-include']), [])
})

test('8: legacy references cannot spread or outlive their cutover', () => {
  for (const name of ['ProviderKey', 'InstanceId', 'NativeRef', 'ProviderRegistry', 'parked/deepseek-agent']) {
    refused('packages/oa/backend/src/index.ts', `const key = '${name}'`)
  }
  const retired = 'packages/oa/paseo-runtime/src/storage.ts'
  const reference = "const path = 'paseo.pid'"
  const before = checkSource(retired, reference, adapting)
  assert.deepEqual(outstanding(before, before), [])
  assert.equal(outstanding(checkSource(retired, reference, { ...adapting, runtime: false }), before).length, 1)
  const cleanup = 'packages/oa/shell/tests/composition/left-daemon.ts'
  const previous = checkSource(cleanup, reference, adapting)
  const during = checkSource(cleanup, reference, { ...adapting, runtime: false })
  assert.deepEqual(outstanding(during, previous), [])
  assert.equal(outstanding(checkSource(cleanup, reference, finished), previous).length, 1)
  const loan = 'ctx.oaBorrowedKernel.acquire()'
  assert.deepEqual(checkSource(kernel, loan, adapting), [])
  refused(frontend, loan)
  refused(kernel, loan)
  refused(kernel, 'export {}')
  const entry = 'import type { NativeRef } from "legacy"'
  const first = checkSource(old, entry, adapting)
  assert.equal(first.length, 1)
  assert.deepEqual(outstanding(first, first), [])
  assert.equal(outstanding(checkSource(old, entry + '; type X = NativeRef', adapting), first).length, 1)
  assert.equal(outstanding(checkSource(old, entry, finished), first).length, 1)
  assert.deepEqual(checkTransition([], adapting), [])
  assert.match(checkTransition([], finished).join('\n'), /openatelier\.patch\.yml.*agent-loop.*刀 4/u)
  assert.deepEqual(checkTransition([{ id: 'agent-loop', disabled: true }], finished), [])
})
