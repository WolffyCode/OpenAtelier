/** Check the enabled workspace, source and test imports, and the entire frozen dependency graph. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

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
      'tests/runtime.spec.ts': ['node:child_process'],
    },
    test: 'vitest run --maxWorkers=2',
  },
  'backend-core/configuration': {
    name: configuration,
    dependencies: { [contract]: 'workspace:*', zod: '4.6.7' },
    imports: ['node:fs', 'node:path', contract, 'zod'],
    tests: [...nodeTests, 'node:fs', 'node:path'],
    test,
  },
  'backend-core/paseo-bridge': {
    name: '@openatelier/backend-core-paseo-bridge',
    dependencies: { [contract]: 'workspace:*', [configuration]: 'workspace:*', [runtime]: 'workspace:*' },
    imports: [contract, runtime, configuration],
    tests: [...nodeTests, ...files, 'node:readline', contract, runtime, configuration],
    fixtures: ['tests/provider.mjs'],
    test,
  },
  'backend-service/gateway': {
    name: '@openatelier/backend-service-gateway',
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
  'plugins/chat': {
    name: '@openatelier/plugin-chat',
    dependencies: { [contract]: 'workspace:*' },
    imports: [contract],
    tests: [...nodeTests, contract],
    test: 'node --test --test-concurrency=2 tests/model/*.test.ts',
    exports: { './model': { types: './lib/client/model/index.d.ts', default: './lib/client/model/index.js' } },
    areas: ['src/client/model/', 'tests/model/'],
  },
}

function checkImports(dir, file, policy) {
  const source = ts.createSourceFile(file, read(join(dir, file)), ts.ScriptTarget.Latest, true)
  const test = file.startsWith('tests/')
  const allowed = [...(test ? policy.tests : policy.imports), ...(policy.fileImports?.[file] ?? [])]
  assert(!source.referencedFiles.length && !source.typeReferenceDirectives.length, 'Unexpected reference in ' + file)
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier?.text
      if (specifier?.startsWith('.')) {
        const target = realpathSync(resolve(root, dir, dirname(file), specifier))
        const inside = area => target.startsWith(resolve(root, dir, area) + sep)
        assert(inside('src') || (test && inside('tests')), 'Import outside package: ' + specifier)
      } else if (specifier) {
        const types = node.isTypeOnly || node.importClause?.isTypeOnly
        assert(allowed.includes(specifier) || (types && policy.types?.includes(specifier)), 'Unexpected import: ' + specifier)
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
        assert(direct && ts.isStringLiteral(call.arguments[0]) && policy.resolvers?.includes(call.arguments[0].text),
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
  for (const area of ['src', 'tests']) {
    const base = join(root, dir, area)
    assert.equal(realpathSync(base), base)
    for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), 'Unexpected symlink: ' + entry.name)
      if (entry.isDirectory()) continue
      const file = relative(join(root, dir), join(entry.parentPath, entry.name))
      if (policy.areas) assert(policy.areas.some(prefix => file.startsWith(prefix)), 'Unexpected package path: ' + file)
      assert(file.endsWith('.ts') || policy.fixtures?.includes(file), 'Unexpected source: ' + file)
      checkImports(dir, file, policy)
    }
  }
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
        assert.equal(ref.version, 'link:' + relative(dir, target), 'Unexpected local resolution: ' + name)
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
  assert.equal(pkg.scripts.build, 'tsc -p tsconfig.json')
  assert.equal(pkg.scripts.test, policy.test)
  assert.deepEqual(pkg.exports, policy.exports ?? { '.': { types: './lib/index.d.ts', default: './lib/index.js' } })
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
  checkPackage('.', {
    name: '@openatelier/workspace',
    devDependencies: { '@types/node': '24.13.3', typescript: '6.0.3', vitest: '4.1.11', yaml: '2.9.1' },
  })
  for (const dir of workspace.packages) checkPackage(dir, packages[dir])
  checkLock()
  console.log('Checked OpenAtelier packages:', workspace.packages.join(', '))
}

check()
