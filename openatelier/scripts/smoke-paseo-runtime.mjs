/**
 * Smoke the 0311 Host plugins inside a packaged desktop runtime. Run it with the packaged Node, from an empty working
 * directory, without NODE_PATH: every module comes from the runtime, and the private daemon starts through the
 * runtime plugin's own entry, connects and stops. Usage: node smoke-paseo-runtime.mjs <directory holding node_modules>
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const hostPlugins = ['agent-directory', 'agent-directory-builtin', 'agent-directory-paseo', 'agent-claude', 'paseo-runtime']
const shipped = [...hostPlugins, 'agent-contracts', 'identity'].map(name => '@openatelier/' + name)
const startMs = 90_000
const stopMs = 30_000

const [deployment] = process.argv.slice(2)
if (!deployment) throw new Error('Usage: node smoke-paseo-runtime.mjs <directory holding node_modules>')
const deploymentRoot = realpathSync(deployment)
const modules = join(deploymentRoot, 'node_modules')
assert.equal(process.env.NODE_PATH, undefined, 'NODE_PATH must be unset')
assert.equal(existsSync(join(process.cwd(), 'node_modules')), false, 'the working directory must not hold node_modules')

const versionOf = name => JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')).version
const versions = Object.fromEntries([...shipped, '@getpaseo/server', '@getpaseo/client'].map(name => [name, versionOf(name)]))
assert.equal(existsSync(join(modules, '@getpaseo', 'server', 'dist', 'server', 'builtin-plugins')), false, 'bundled plugins shipped')

// The Host plugins ship inactive: the OpenAtelier deployment patch must not insert any of them.
const patch = readFileSync(join(modules, '@deepseek-ai', 'dsh-desktop-host', 'openatelier.patch.yml'), 'utf8')
for (const name of hostPlugins) assert.equal(patch.includes('@openatelier/' + name), false, name + ' is enabled by default')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-smoke-')))
writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
const { apply } = await import(pathToFileURL(join(modules, '@openatelier', 'paseo-runtime', 'lib', 'index.js')).href)
let runtime
const disposers = []
await apply({
  workspaceRegistry: { activities: { register: () => () => {} } },
  provide: (_name, service) => { runtime = service },
  effect: (register) => { disposers.push(register()) },
}, { root, channel: 'alpha', installationId: 'packaged-smoke', deploymentRoot, timeoutMs: startMs })
assert.ok(runtime, 'the runtime plugin provided no service')
const lease = await runtime.acquire(AbortSignal.timeout(startMs))
const generation = lease.generation
assert.equal(lease.lost.aborted, false)
lease.release()
const stopped = await runtime.stop('quit', performance.now() + stopMs, AbortSignal.timeout(stopMs))
assert.deepEqual(stopped, { kind: 'stopped' })
for (const dispose of disposers) await dispose()
console.log(JSON.stringify({ versions, generation, stopped, root }))
