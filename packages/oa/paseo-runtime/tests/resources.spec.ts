/** Only the deployment's own server may supply executable resources. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { pathToFileURL } from 'node:url'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { privateSupervisor } from '../src/private-server.ts'
import { serverResources } from '../src/resources.ts'

const control = 'dist/server/server/daemon-instance.js'
const supervisor = 'dist/scripts/supervisor-entrypoint.js'
const terminal = 'dist/server/terminal-worker/terminal-worker.mjs'

function artifact(context: TestContext) {
  const { root, decoy } = isolation(context)
  const server = join(root, 'deployment', 'node_modules', '@getpaseo', 'server')
  const files = [
    control, supervisor, terminal, 'dist/scripts/supervisor.js', 'dist/src/server/daemon-instance.js',
    'dist/server/server/daemon-worker.js', 'dist/server/terminal-worker/shell-integration/zsh/.zshenv',
    'dist/server/terminal-worker/shell-integration/zsh/paseo-integration.zsh',
  ]
  for (const file of files) {
    const path = join(server, file)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 })
  }
  const manifest = join(server, 'package.json')
  writeFileSync(manifest, JSON.stringify({ name: '@getpaseo/server', version: '0.22.4' }), { mode: 0o600 })
  const entry = pathToFileURL(join(server, control)).href
  return { deployment: join(root, 'deployment'), server, entry, decoy, manifest }
}

test('requires the pinned release and confines resolution to the installation', (context) => {
  const { deployment, server, entry, decoy, manifest } = artifact(context)
  assert.deepEqual(serverResources(deployment, entry), { supervisor: join(server, supervisor), version: '0.22.4' })
  assert.throws(() => serverResources('relative', entry), /absolute installation root/)
  assert.throws(() => serverResources(decoy, entry), /location/)
  writeFileSync(manifest, JSON.stringify({ name: '@getpaseo/server', version: '0.21.3' }))
  assert.throws(() => serverResources(deployment, entry), /release/)
})

test('rejects missing or redirected terminal worker code', (context) => {
  const { deployment, server, entry, decoy } = artifact(context)
  const file = join(server, terminal)
  const outside = join(decoy, 'worker.mjs')
  renameSync(file, outside)
  assert.throws(() => serverResources(deployment, entry), { code: 'ENOENT' })
  symlinkSync(outside, file)
  assert.throws(() => serverResources(deployment, entry), /regular file/)
})

test('the private launcher reuses a complete copy only within one Paseo release', (context) => {
  const { server, deployment } = artifact(context)
  const entry = join(server, supervisor)
  const plugins = join('dist', 'server', 'builtin-plugins')
  const data = join(dirname(deployment), 'data')
  assert.equal(privateSupervisor(entry, 'one', data), entry)
  mkdirSync(join(server, plugins))
  const first = privateSupervisor(entry, 'one', data)
  assert.equal(existsSync(join(dirname(first), '..', 'server', 'builtin-plugins')), false)
  const original = readFileSync(first, 'utf8')
  writeFileSync(entry, 'new release')
  assert.equal(privateSupervisor(entry, 'one', data), first)
  assert.equal(readFileSync(first, 'utf8'), original)
  const second = privateSupervisor(entry, 'two', data)
  assert.notEqual(first, second)
  assert.equal(readFileSync(second, 'utf8'), 'new release')
  assert.equal(existsSync(join(server, plugins)), true)
})
