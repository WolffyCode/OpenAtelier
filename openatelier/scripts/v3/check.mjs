/** Check the enabled workspace, source and test imports, and the entire frozen dependency graph. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserEntries, checkWebOutput, fonts, webDir } from './web.mjs'

const root = fileURLToPath(new URL('../../../packages/oa/', import.meta.url))
const load = createRequire(join(root, 'package.json'))
const ts = load('typescript')
const yaml = load('yaml')
const read = file => readFileSync(join(root, file), 'utf8')
const workspace = yaml.parse(read('pnpm-workspace.yaml'))
const lock = yaml.parse(read('pnpm-lock.yaml'))
const legacy = /@deepseek-ai\/|(?:^|["/@\s])(?:dsh|cordis)(?:[-/:@."\s]|$)/i
const official = { '@getpaseo/client': '0.22.4', '@getpaseo/protocol': '0.22.4' }
const clientTypes = '@getpaseo/client/internal/daemon-client'
const providerConfig = '@getpaseo/protocol/provider-config'
const daemonControl = '@getpaseo/server/daemon-control'
const client = '@getpaseo/client/node'
const nodeTests = ['node:test', 'node:assert/strict']
const files = ['node:crypto', 'node:fs', 'node:path']
const contract = '@openatelier/contracts-backend'
const runtime = '@openatelier/paseo-service-runtime'
const configuration = '@openatelier/backend-core-configuration'
const backendClient = '@openatelier/frontend-backend-client'
const test = 'node --test --test-concurrency=2 tests/*.test.ts'
const chat = '@openatelier/plugin-chat'
const model = chat + '/model'
const views = chat + '/views'
const bridge = '@openatelier/backend-core-paseo-bridge'
const gateway = '@openatelier/backend-service-gateway'
const layout = '@openatelier/backend-core-layout'
const ui = '@openatelier/frontend-ui-base'
const card = '@openatelier/frontend-card'
const canvas = '@openatelier/frontend-canvas'
const shell = '@openatelier/frontend-shell'

function frontend(name, local, vitest = false, external = {}) {
  const imports = [...local, ...Object.keys(external)]
  return {
    name,
    dependencies: { ...Object.fromEntries(local.map(key => [key, 'workspace:*'])), ...external },
    imports,
    tests: [...imports, ...nodeTests, ...(vitest ? ['vitest'] : [])],
    test: vitest ? 'vitest run --maxWorkers=2' : test,
  }
}

const packages = {
  'contracts/backend': {
    name: contract,
    dependencies: { zod: '4.6.7' },
    devDependencies: official,
    imports: ['zod'],
    types: [clientTypes, '@getpaseo/protocol/messages', '@getpaseo/protocol/agent-types'],
    tests: nodeTests,
    test,
  },
  'paseo-service/runtime': {
    name: runtime,
    dependencies: { ...official, '@getpaseo/server': '0.22.4' },
    imports: [...files, 'node:url', 'node:child_process', 'node:timers/promises', client, providerConfig, daemonControl],
    types: [clientTypes],
    tests: [...files, 'node:readline', 'vitest', clientTypes, daemonControl],
    resolvers: [client, providerConfig, daemonControl],
    fixtures: ['tests/provider.mjs', 'tests/derived.mjs'],
    fileImports: {
      'src/providers.ts': ['@getpaseo/protocol/provider-manifest'],
      'src/worker.ts': ['@getpaseo/server', 'node:os'],
      'tests/derived.spec.ts': ['node:child_process'],
      'tests/runtime.spec.ts': ['node:child_process', 'node:net'],
    },
    test: 'vitest run --maxWorkers=2',
  },
  'backend-core/configuration': {
    fileImports: { 'src/codex.ts': ['node:child_process'] },
    name: configuration,
    dependencies: { [contract]: 'workspace:*', zod: '4.6.7' },
    imports: ['node:fs', 'node:path', contract, 'zod'],
    tests: [...nodeTests, 'node:fs', 'node:path'],
    test,
  },
  'backend-core/layout': {
    name: layout,
    dependencies: { [contract]: 'workspace:*' },
    imports: [...files, contract],
    tests: [...nodeTests, ...files, contract],
    test,
  },
  'backend-core/paseo-bridge': {
    name: bridge,
    dependencies: { [contract]: 'workspace:*', [configuration]: 'workspace:*', [runtime]: 'workspace:*', [layout]: 'workspace:*',
      '@getpaseo/protocol': official['@getpaseo/protocol'] },
    fileImports: { 'src/history.ts': ['@getpaseo/protocol/agent-labels'] },
    imports: [contract, runtime, configuration, layout],
    tests: [...nodeTests, ...files, 'node:readline', contract, runtime, configuration],
    fixtures: ['tests/provider.mjs'],
    test,
  },
  'backend-service/gateway': {
    name: gateway,
    dependencies: { [contract]: 'workspace:*', ws: '8.23.2' },
    devDependencies: { [backendClient]: 'workspace:*', '@types/ws': '8.18.1' },
    imports: ['node:crypto', 'node:http', 'ws', contract],
    tests: [...nodeTests, 'node:events', 'node:http', 'ws', contract, backendClient],
    test,
  },
  'frontend/backend-client': {
    name: backendClient,
    dependencies: { [contract]: 'workspace:*' },
    imports: [contract],
    tests: [...nodeTests, contract],
    test,
  },
  'frontend/ui-base': frontend(ui, []),
  'frontend/card': frontend(card, [contract, ui], true),
  'frontend/canvas': frontend(canvas, [contract, ui, card], true),
  'frontend/shell': frontend(shell, [contract, ui, canvas], false, { fuzzysort: '4.0.2', 'pinyin-pro': '3.29.5' }),
  'plugins/chat': {
    name: chat,
    dependencies: { [contract]: 'workspace:*' },
    imports: [contract],
    tests: [...nodeTests, contract],
    test: 'node --test --test-concurrency=2 tests/model/*.test.ts tests/views/*.test.ts',
    exports: {
      './model': { types: './lib/client/model/index.d.ts', default: './lib/client/model/index.js' },
      './views': { types: './lib/client/views/index.d.ts', default: './lib/client/views/index.js' },
    },
    areas: ['src/client/model/', 'tests/model/', 'src/client/views/', 'tests/views/'],
    assets: [
      'README.md', 'NOTICE', 'LICENSE-Apache-2.0.txt', 'LICENSE-lucide-ISC.txt',
      ...fonts.map(name => 'fonts/' + name),
    ].map(name => 'src/client/views/' + name),
  },
  [webDir]: {
    name: '@openatelier/web',
    dependencies: Object.fromEntries([bridge, gateway, contract, backendClient, ui, canvas, shell, chat].map(name => [name, 'workspace:*'])),
    devDependencies: { '@types/node': '24.13.3', esbuild: '0.25.12', typescript: '6.0.3' },
    build: 'tsc -p tsconfig.json && node lib/build.js',
    test,
    imports: [],
    tests: [...nodeTests, 'node:fs', contract, model, shell, canvas, ui],
    testTypes: [backendClient, bridge],
    fileImports: {
      'src/start.ts': ['node:child_process', 'node:readline', contract, './server.ts'],
      'src/server.ts': ['node:fs', 'node:path', bridge, gateway, contract, './static.ts'],
      'src/static.ts': ['node:fs', './assets.ts'],
      'src/assets.ts': [],
      'src/build.ts': ['node:fs', 'node:url', 'esbuild', './assets.ts'],
      ...Object.fromEntries(browserEntries.map(name => [
        'src/' + name + '.ts',
        [contract, backendClient, model, views, ...(['page', 'sessions'].includes(name) ? [shell, canvas, ui] : []),
          ...browserEntries.map(entry => './' + entry + '.ts')],
      ])),
    },
  },
}

function checkImports(dir, file, policy) {
  const path = join(root, dir, file)
  assert.equal(realpathSync(path), path)
  const source = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const test = file.startsWith('tests/')
  const webSource = dir === webDir && !test
  const sourcePath = file.replace(/^lib\/(.*)\.js$/, 'src/$1.ts')
  const specific = policy.fileImports?.[sourcePath]
  if (webSource) assert(specific, 'Unknown web entry: ' + file)
  const allowed = [...(test ? policy.tests : policy.imports), ...(specific ?? [])]
  const types = test && policy.testTypes ? policy.testTypes : policy.types
  const resolvers = webSource && sourcePath === 'src/build.ts' ? [views] : policy.resolvers
  assert(!source.referencedFiles.length && !source.typeReferenceDirectives.length, 'Unexpected reference in ' + file)
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier?.text
      if (specifier?.startsWith('.')) {
        const target = realpathSync(resolve(root, dir, dirname(file), specifier))
        const inside = area => target.startsWith(resolve(root, dir, area) + sep)
        if (webSource) {
          const local = file.startsWith('lib/') ? specifier.replace(/\.js$/, '.ts') : specifier
          assert(allowed.includes(local), 'Unexpected web import: ' + specifier)
        } else {
          assert(inside('src') || (test && inside('tests')), 'Import outside package: ' + specifier)
          if (file.startsWith('src/client/model/')) assert(inside('src/client/model'), 'Model cannot import views')
        }
      } else if (specifier) {
        const typeOnly = node.isTypeOnly || node.importClause?.isTypeOnly
        const httpType = webSource && sourcePath === 'src/static.ts' && specifier === 'node:http'
        assert(allowed.includes(specifier) || (typeOnly && (httpType || types?.includes(specifier))),
          'Unexpected import: ' + specifier)
      }
    }
    if (ts.isCallExpression(node)) {
      assert(node.expression.kind !== ts.SyntaxKind.ImportKeyword && node.expression.text !== 'require',
        'Dynamic module loading in ' + file)
    }
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      const access = node.parent
      assert(ts.isPropertyAccessExpression(access), 'Indirect import.meta access in ' + file)
      if (access.name.text === 'resolve') {
        const call = access.parent
        const direct = ts.isCallExpression(call) && call.expression === access && call.arguments.length === 1
        assert(direct && ts.isStringLiteral(call.arguments[0]) && resolvers?.includes(call.arguments[0].text),
          'Unexpected module resolution in ' + file)
      }
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node)) {
      assert.fail('Use static ESM imports in ' + file)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

function checkSources(dir, policy) {
  const assets = new Set(policy.assets)
  for (const area of ['src', 'tests']) {
    const base = join(root, dir, area)
    assert.equal(realpathSync(base), base)
    for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), 'Unexpected symlink: ' + entry.name)
      if (entry.isDirectory()) continue
      const file = relative(join(root, dir), join(entry.parentPath, entry.name))
      if (policy.areas) assert(policy.areas.some(prefix => file.startsWith(prefix)), 'Unexpected package path: ' + file)
      if (assets.delete(file)) continue
      assert(file.endsWith('.ts') || policy.fixtures?.includes(file), 'Unexpected source: ' + file)
      checkImports(dir, file, policy)
    }
  }
  assert.equal(assets.size, 0, 'Missing chat resources: ' + [...assets].join(', '))
}

function checkPackage(dir, policy) {
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  const importer = lock.importers[dir]
  assert(!legacy.test(JSON.stringify(pkg)), 'Unexpected package metadata')
  assert(!pkg.optionalDependencies && !pkg.peerDependencies, 'Unexpected dependency section')
  assert(!pkg.imports && !pkg.pnpm, 'Dependency resolution must stay in the workspace')
  assert.equal(pkg.name, policy.name)
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  for (const section of ['dependencies', 'devDependencies']) {
    const declared = pkg[section] ?? {}
    assert.deepEqual(declared, policy[section] ?? {}, dir + ' ' + section)
    const locked = Object.entries(importer[section] ?? {}).map(([name, ref]) => {
      if (ref.specifier === 'workspace:*') {
        const target = Object.keys(packages).find(key => packages[key].name === name)
        assert(target, 'Unknown local package: ' + name)
        assert.equal(ref.version, 'link:' + relative(resolve(root, dir), resolve(root, target)), 'Unexpected local resolution: ' + name)
        assert.equal(realpathSync(join(root, dir, 'node_modules', name)), join(root, target))
      } else {
        assert.equal(ref.version.split('(')[0], ref.specifier, 'Unexpected resolution: ' + name)
      }
      return [name, ref.specifier]
    })
    assert.deepEqual(declared, Object.fromEntries(locked), dir + ' ' + section)
  }
  if (dir === '.') return
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.scripts.build, policy.build ?? 'tsc -p tsconfig.json')
  assert.equal(pkg.scripts.test, policy.test)
  if (dir === webDir || policy.name === chat || dir.startsWith('frontend/') || policy.name === layout) {
    assert.equal(pkg.scripts.typecheck, 'tsc -p tsconfig.test.json')
  }
  if (dir === webDir) {
    assert.equal(pkg.exports, undefined)
    assert.equal(pkg.scripts.start, 'node lib/start.js')
  } else {
    assert.deepEqual(pkg.exports, policy.exports ?? { '.': { types: './lib/index.d.ts', default: './lib/index.js' } })
  }
  checkSources(dir, policy)
}

function checkLock() {
  const reachable = new Set()
  function visit(entry) {
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, ref] of Object.entries(entry[group] ?? {})) {
        if (ref.specifier === 'workspace:*') continue
        const key = name + '@' + (ref.version ?? ref)
        if (reachable.has(key)) continue
        assert(Object.hasOwn(lock.snapshots, key), 'Missing dependency: ' + key)
        reachable.add(key)
        visit(lock.snapshots[key])
      }
    }
  }
  for (const importer of Object.values(lock.importers)) visit(importer)
  assert.deepEqual(new Set(Object.keys(lock.snapshots)), reachable, 'Unreachable lock snapshots')
  const registry = new Set([...reachable].map(key => key.split('(')[0]))
  assert.deepEqual(new Set(Object.keys(lock.packages)), registry, 'Unreachable registry packages')
  for (const [key, entry] of Object.entries(lock.packages)) {
    assert(!legacy.test(key) && !key.startsWith('@openatelier/'), 'Unexpected dependency: ' + key)
    assert(entry.resolution.integrity && !entry.resolution.tarball, 'Expected registry integrity: ' + key)
    if (key.startsWith('@getpaseo/')) assert(key.endsWith('@0.22.4'), 'Unexpected Paseo release: ' + key)
  }
}

function check() {
  assert.equal(realpathSync(join(root, 'vitest.config.mjs')), join(root, 'vitest.config.mjs'))
  assert.deepEqual(workspace, {
    packages: Object.keys(packages),
    allowBuilds: { esbuild: false, 'msgpackr-extract': false, 'node-pty': false },
  })
  assert.deepEqual(Object.keys(lock.importers).sort(), ['.', ...workspace.packages].sort())
  for (const name of ['shell/NOTICE', 'ui-base/NOTICE', 'ui-base/LICENSE-Apache-2.0.txt', 'ui-base/LICENSE-one-dark-pro-MIT.txt']) {
    const path = join(root, 'frontend', name)
    assert.equal(realpathSync(path), path)
    assert(readFileSync(path).length > 0, 'Missing UI attribution: ' + name)
  }
  checkPackage('.', {
    name: '@openatelier/workspace',
    devDependencies: { '@types/node': '24.13.3', typescript: '6.0.3', vitest: '4.1.11', yaml: '2.9.1' },
  })
  for (const dir of workspace.packages) checkPackage(dir, packages[dir])
  checkLock()
  console.log('Checked OpenAtelier packages:', workspace.packages.join(', '))
}

check()
if (process.argv[2] === '--web-output') {
  const policy = packages[webDir]
  for (const file of Object.keys(policy.fileImports)) {
    checkImports(webDir, file.replace('src/', 'lib/').replace(/\.ts$/, '.js'), policy)
  }
  checkWebOutput(root)
}
