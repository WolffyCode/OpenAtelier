/** Check only the enabled workspace, including source imports, tests and the frozen dependency graph. */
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
const manifest = dir => JSON.parse(read(join(dir, 'package.json')))

const workspace = yaml.parse(read('pnpm-workspace.yaml'))
const lock = yaml.parse(read('pnpm-lock.yaml'))
const official = ['@getpaseo/client', '@getpaseo/protocol']
const contracts = 'contracts/backend'
const legacy = /@deepseek-ai\/|(?:^|["/@\s])(?:dsh|cordis)(?:[-/:@."\s]|$)/i

function checkImports(dir, file) {
  const source = ts.createSourceFile(file, read(join(dir, file)), ts.ScriptTarget.Latest)
  const test = file.startsWith('tests/')
  const allowed = test ? ['node:test', 'node:assert/strict'] : ['zod']
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier?.text
      if (specifier?.startsWith('.')) {
        const target = realpathSync(resolve(root, dir, dirname(file), specifier))
        const inside = area => target.startsWith(resolve(root, dir, area) + sep)
        assert(inside('src') || (test && inside('tests')), 'Import outside package: ' + specifier)
      } else if (specifier) {
        const types = node.isTypeOnly || node.importClause?.isTypeOnly
        const native = official.some(pkg => specifier.startsWith(pkg + '/'))
        assert(allowed.includes(specifier) || (types && native), 'Unexpected import: ' + specifier)
      }
    }
    if (ts.isCallExpression(node)) {
      assert(node.expression.kind !== ts.SyntaxKind.ImportKeyword && node.expression.text !== 'require',
        'Dynamic module loading in ' + file)
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node)) {
      assert.fail('Use static ESM imports in ' + file)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

function checkPackage(dir) {
  const pkg = manifest(dir)
  const importer = lock.importers[dir]
  assert(!legacy.test(JSON.stringify(pkg)), 'Unexpected package metadata')
  assert(!pkg.optionalDependencies && !pkg.peerDependencies, 'Unexpected dependency section')
  assert(!pkg.imports && !pkg.pnpm, 'Dependency resolution must stay in the workspace')
  for (const section of ['dependencies', 'devDependencies']) {
    const declared = pkg[section] ?? {}
    const locked = Object.entries(importer[section] ?? {}).map(([name, ref]) => [name, ref.specifier])
    assert.deepEqual(declared, Object.fromEntries(locked), dir + ' ' + section)
    for (const version of Object.values(declared)) {
      assert(/^\d+\.\d+\.\d+$/.test(version), 'Expected pinned registry dependency')
    }
  }
  if (dir === '.') {
    assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@types/node', 'typescript', 'yaml'])
    assert(!pkg.dependencies)
    return
  }
  assert.equal(pkg.name, '@openatelier/contracts-backend')
  assert.deepEqual(Object.keys(pkg.dependencies), ['zod'])
  assert.deepEqual(pkg.devDependencies, Object.fromEntries(official.map(name => [name, '0.22.4'])))
  assert.deepEqual(pkg.exports, { '.': { types: './lib/index.d.ts', default: './lib/index.js' } })
  for (const area of ['src', 'tests']) {
    for (const entry of readdirSync(join(root, dir, area), { recursive: true, withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), 'Unexpected symlink: ' + entry.name)
      if (entry.isDirectory()) continue
      assert(entry.name.endsWith('.ts'), 'Unexpected source: ' + entry.name)
      checkImports(dir, relative(join(root, dir), join(entry.parentPath, entry.name)))
    }
  }
}

function check() {
  assert.deepEqual(workspace, { packages: [contracts] })
  const dirs = ['.', ...workspace.packages]
  assert.deepEqual(Object.keys(lock.importers).sort(), dirs.sort())
  for (const [key, entry] of Object.entries(lock.packages)) {
    assert(!legacy.test(key) && !key.startsWith('@openatelier/'), 'Unexpected dependency: ' + key)
    assert(entry.resolution.integrity && !entry.resolution.tarball, 'Expected registry integrity: ' + key)
  }
  for (const dir of dirs) checkPackage(dir)
  console.log('Checked OpenAtelier workspace and contracts')
}

check()
