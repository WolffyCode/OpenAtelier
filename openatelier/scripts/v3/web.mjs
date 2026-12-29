/** Browser inputs and public assets of the standalone Web application. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const webDir = '../../openatelier/apps/web'
export const browserEntries = ['browser', 'launch', 'page', 'navigation', 'connection', 'quit', 'official/frontend']
export const fonts = [
  'inter-latin-wght-normal.woff2', 'Inter-OFL.txt',
  'jetbrains-mono-latin-wght-normal.woff2', 'JetBrainsMono-OFL.txt',
]

function checkBundle(root, app) {
  const meta = JSON.parse(readFileSync(join(app, 'lib/browser-meta.json'), 'utf8'))
  const files = Object.keys(meta.inputs)
  const local = browserEntries.map(name => 'lib/' + name + '.js')
  const modules = ['contracts/plugin/lib', 'frontend/plugin-kernel/lib', 'plugins/chat/lib/client/plugin',
    'contracts/backend/lib', 'frontend/backend-client/lib', 'plugins/chat/lib/client/model',
    'plugins/chat/lib/client/views', 'frontend/ui-base/lib', 'frontend/card/lib', 'frontend/canvas/lib', 'frontend/shell/lib',
    'plugins/terminal/lib/client/plugin', 'plugins/terminal/lib/client/model', 'plugins/terminal/lib/client/views']
  const external = ['contracts/backend/node_modules/zod', 'frontend/shell/node_modules/fuzzysort',
    'frontend/shell/node_modules/pinyin-pro', ...['xterm', 'addon-webgl', 'addon-web-links'].map(name =>
      'plugins/terminal/node_modules/@xterm/' + name)].map(dir => realpathSync(join(root, dir)))
  for (const dir of external) assert(dir.startsWith(join(root, 'node_modules/.pnpm') + sep))
  const labels = realpathSync(join(root, 'contracts/backend/node_modules/@getpaseo/protocol/dist/agent-labels.js'))
  assert(labels.startsWith(join(root, 'node_modules/.pnpm') + sep))
  const roots = [...modules.map(dir => join(root, dir)), ...external]
  const inputs = new Set()
  const manifests = ['chat', 'terminal'].map(name => join(root, 'plugins', name, 'lib/manifest.js'))
  for (const name of files) {
    const path = resolve(app, name)
    assert.equal(realpathSync(path), path)
    assert(manifests.includes(path) || path === labels || local.includes(name) || roots.some(dir => path.startsWith(dir + sep)),
      'Unexpected browser input: ' + name)
    assert.equal(statSync(path).size, meta.inputs[name].bytes, 'Stale browser input: ' + name)
    for (const edge of meta.inputs[name].imports) {
      assert(!edge.external && Object.hasOwn(meta.inputs, edge.path), 'Unbundled dependency: ' + edge.path)
    }
    inputs.add(path)
  }
  for (const manifest of manifests) assert(inputs.has(manifest), 'Missing plugin manifest: ' + manifest)
  for (const file of local) assert(inputs.has(join(app, file)), 'Missing browser entry: ' + file)
  for (const dir of modules) assert(inputs.has(join(root, dir, 'index.js')), 'Missing public entry: ' + dir)
  for (const file of ['styles.js', 'composer/styles.js', 'pickers/styles.js', 'requests/styles.js', 'thread/styles.js']) {
    assert(inputs.has(join(root, 'plugins/chat/lib/client/views', file)), 'Missing chat styles: ' + file)
  }
  const output = 'lib/public/chat.js'
  assert.deepEqual(Object.keys(meta.outputs), [output])
  assert.equal(meta.outputs[output].entryPoint, 'lib/browser.js')
  assert.deepEqual(meta.outputs[output].imports, [])
  const bundle = readFileSync(join(app, output))
  assert.equal(bundle.length, meta.outputs[output].bytes, 'Stale browser bundle')
  return bundle
}

/** Verify esbuild's actual dependency graph and the files published by the static routes. */
export function checkWebOutput(root) {
  const app = resolve(root, webDir)
  const bundle = checkBundle(root, app)
  const output = join(app, 'lib/public')
  assert.deepEqual(readdirSync(output).sort(), ['chat.js', 'fonts'])
  assert.deepEqual(readdirSync(join(output, 'fonts')).sort(), [...fonts].sort())
  for (const name of fonts) {
    const source = join(root, 'plugins/chat/src/client/views/fonts', name)
    const target = join(output, 'fonts', name)
    assert.equal(realpathSync(target), target)
    assert(readFileSync(source).equals(readFileSync(target)), 'Changed font or license: ' + name)
    if (name.endsWith('.woff2')) assert(bundle.includes('/fonts/' + name), 'Missing font URL: ' + name)
  }
  console.log('Checked Web build tools, server, browser bundle and public assets')
}
