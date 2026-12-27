/**
 * Smoke the 0311 Host plugins inside a packaged desktop runtime. Packaging runs it (apps/desktop/scripts/smoke-daemon.ts)
 * with the application's own executable, from an empty working directory, without NODE_PATH: every module comes from the
 * runtime, and the private daemon starts through the runtime plugin's own entry, connects and stops.
 * Usage: ELECTRON_RUN_AS_NODE=1 <application executable> smoke-paseo-runtime.mjs <application>/Contents/Resources/app.asar/dsh
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { smokeOaCli } from './smoke-oa-cli.mjs'

const hostPlugins = ['agent-directory', 'agent-directory-paseo', 'agent-claude', 'agent-codex', 'paseo-runtime']
const shipped = [...hostPlugins, 'agent-contracts', 'identity'].map(name => '@openatelier/' + name)
const startMs = 90_000
const stopMs = 30_000

const [deployment] = process.argv.slice(2)
if (!deployment) throw new Error('Usage: node smoke-paseo-runtime.mjs <directory holding node_modules>')
const deploymentRoot = realpathSync(deployment)
const modules = join(deploymentRoot, 'node_modules')
assert.equal(process.env.NODE_PATH, undefined, 'NODE_PATH must be unset')
assert.equal(existsSync(join(process.cwd(), 'node_modules')), false, 'the working directory must not hold node_modules')

smokeOaCli(deploymentRoot)

const versionOf = name => JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')).version
const versions = Object.fromEntries([...shipped, '@getpaseo/server', '@getpaseo/client'].map(name => [name, versionOf(name)]))
assert.equal(existsSync(join(modules, '@getpaseo', 'server', 'dist', 'server', 'builtin-plugins')), false, 'built-ins must be outside app.asar')
const builtins = join(deploymentRoot, '..', '..', 'builtin-plugins')
const worktreePlugin = 'worktree-include'
assert.deepEqual(readdirSync(builtins), [worktreePlugin], 'unexpected built-in plugin inventory')
assert.ok(existsSync(join(builtins, worktreePlugin, 'LICENSE')), 'worktree-include license missing')

// The OpenAtelier deployment patch must insert every Host plugin.
const patch = readFileSync(join(modules, '@deepseek-ai', 'dsh-desktop-host', 'openatelier.patch.yml'), 'utf8')
for (const name of hostPlugins) assert.ok(patch.includes(`name: '@openatelier/${name}'`), name + ' is not enabled')

// Files the runtime starts by path, which no import would miss.
for (const file of ['plugin', 'scripts/stop-later.mjs']) assert.ok(existsSync(join(modules, '@openatelier', 'paseo-runtime', file)), file + ' did not ship')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-smoke-')))
writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
const { apply } = await import(pathToFileURL(join(modules, '@openatelier', 'paseo-runtime', 'lib', 'index.js')).href)
let runtime
const disposers = []
await apply({
  oaHostSource: { local: () => ({ id: 'packaged-smoke', name: 'smoke', isLocal: true, online: true }) },
  workspaceRegistry: { activities: { register: () => () => {} } },
  provide: (_name, service) => { runtime = service },
  effect: (register) => { disposers.push(register()) },
}, { root, channel: 'alpha', deploymentRoot, providers: { claude: {} }, timeoutMs: startMs })
assert.ok(runtime, 'the runtime plugin provided no service')
const lease = await runtime.acquire(AbortSignal.timeout(startMs))
const generation = lease.generation
let stopped
try {
  assert.equal(lease.lost.aborted, false)
  // The daemon stays online even if a built-in failed to compile.
  const logs = await lease.client.getPluginLogs(worktreePlugin)
  assert.ok(logs.some(entry => entry.message === '[paseo] Plugin ready'), 'worktree-include did not start')
} finally {
  lease.release()
  stopped = await runtime.stop('quit', performance.now() + stopMs, AbortSignal.timeout(stopMs))
  for (const dispose of disposers) await dispose()
}
assert.deepEqual(stopped, { kind: 'stopped' })
console.log(JSON.stringify({ versions, generation, stopped, root }))
