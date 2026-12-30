/** Browser inputs and public assets of the standalone Web application. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'

export const webDir = '../../openatelier/apps/web'
export const browserEntries = ['browser', 'launch', 'page', 'navigation', 'connection', 'quit', 'official/frontend']
export const fonts = [
  'inter-latin-wght-normal.woff2', 'Inter-OFL.txt',
  'jetbrains-mono-latin-wght-normal.woff2', 'JetBrainsMono-OFL.txt',
]

/** @returns The directory of every package that the inputs of a bundle are from. */
export function packageDirs(inputs) {
  const dirs = inputs.map(name => /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(name)?.[0]).filter(Boolean)
  return [...new Set(dirs)]
}

/** What markdown-it loads besides its own files. Its other dependency, argparse, serves only its command line. */
export const markdownParts = ['entities', 'linkify-it', 'mdurl', 'punycode.js', 'uc.micro']

function checkBundle(root, app) {
  const meta = JSON.parse(readFileSync(join(app, 'lib/browser-meta.json'), 'utf8'))
  const files = Object.keys(meta.inputs)
  const local = browserEntries.map(name => 'lib/' + name + '.js')
  const modules = ['contracts/plugin/lib', 'frontend/plugin-kernel/lib', 'plugins/chat/lib/client/plugin',
    'contracts/backend/lib', 'frontend/backend-client/lib', 'plugins/chat/lib/client/model',
    'plugins/chat/lib/client/views', 'frontend/ui-base/lib', 'frontend/card/lib', 'frontend/canvas/lib', 'frontend/shell/lib',
    'plugins/terminal/lib/client/plugin', 'plugins/terminal/lib/client/model', 'plugins/terminal/lib/client/views',
    'plugins/settings/lib/client/plugin', 'plugins/manager/lib/client/plugin', 'frontend/ui-react/lib']
  const scheduler = realpathSync(join(realpathSync(join(root, 'frontend/ui-react/node_modules/react-dom')), '../scheduler'))
  const markdown = realpathSync(join(root, 'frontend/ui-base/node_modules/markdown-it'))
  const parts = markdownParts.map(name => realpathSync(join(markdown, '..', name)))
  const external = [markdown, ...parts, scheduler, ...['contracts/backend/node_modules/zod', 'frontend/ui-base/node_modules/fuzzysort',
    'frontend/ui-base/node_modules/pinyin-pro', 'frontend/ui-react/node_modules/react', 'frontend/ui-react/node_modules/react-dom', ...['xterm', 'addon-webgl', 'addon-web-links'].map(name =>
      'plugins/terminal/node_modules/@xterm/' + name)].map(dir => realpathSync(join(root, dir)))]
  for (const dir of external) assert(dir.startsWith(join(root, 'node_modules/.pnpm') + sep))
  const protocol = ['agent-labels', 'timeline-turn'].map(name =>
    realpathSync(join(root, 'contracts/backend/node_modules/@getpaseo/protocol/dist', name + '.js')))
  for (const file of protocol) assert(file.startsWith(join(root, 'node_modules/.pnpm') + sep))
  const roots = [...[...modules, 'plugins/settings/lib/client', 'plugins/manager/lib/client'].map(dir => join(root, dir)), ...external]
  const inputs = new Set()
  const manifests = ['chat', 'terminal', 'settings', 'manager'].map(name => join(root, 'plugins', name, 'lib/manifest.js'))
  for (const name of files) {
    const path = resolve(app, name)
    assert.equal(realpathSync(path), path)
    assert(manifests.includes(path) || protocol.includes(path) || local.includes(name) || roots.some(dir => path.startsWith(dir + sep)),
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
  assert.equal(meta.outputs[output].entryPoint, 'lib/browser.js')
  const outputs = Object.keys(meta.outputs)
  for (const name of outputs) {
    assert(name === output || /^lib\/public\/chunks\/[\w-]+\.js$/.test(name), 'Unexpected browser output: ' + name)
    assert.equal(readFileSync(join(app, name)).length, meta.outputs[name].bytes, 'Stale browser bundle: ' + name)
    for (const edge of meta.outputs[name].imports) assert(!edge.external && outputs.includes(edge.path), 'Unbundled dependency: ' + edge.path)
  }
  checkFirstLoad(meta.outputs, output)
  return { inputs: files, bundle: readFileSync(join(app, output)), chunks: outputs.filter(name => name !== output).map(name => basename(name)) }
}

/** React comes with the settings, never with the page. */
function checkFirstLoad(outputs, entry) {
  const loaded = new Set([entry])
  for (const name of loaded) {
    const { inputs, imports } = outputs[name]
    const early = Object.keys(inputs).find(input => /node_modules\/(?:react|react-dom|scheduler)\/|frontend\/ui-react\//.test(input))
    assert(!early, 'Loaded before the settings open: ' + early)
    for (const edge of imports) if (edge.kind === 'import-statement') loaded.add(edge.path)
  }
}

/** Verify esbuild's actual dependency graph and the files published by the static routes. */
export function checkWebOutput(root, checkWorks) {
  const app = resolve(root, webDir)
  const { bundle, chunks, inputs } = checkBundle(root, app)
  checkWorks(root, inputs)
  const output = join(app, 'lib/public')
  assert.deepEqual(readdirSync(output).sort(), ['chat.js', 'chunks', 'fonts'])
  assert.deepEqual(readdirSync(join(output, 'chunks')).sort(), chunks.sort())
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
