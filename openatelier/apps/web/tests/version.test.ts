import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

function fixture(t: TestContext, packaged: boolean) {
  const root = realpathSync(mkdtempSync('/tmp/oa-version-'))
  t.after(() => rmSync(root, { recursive: true }))
  const server = packaged ? join(root, 'Test.app/Contents/Resources/server') : root
  const web = join(server, 'openatelier/apps/web')
  mkdirSync(join(web, 'src'), { recursive: true })
  copyFileSync(join(import.meta.dirname, '../src/version.ts'), join(web, 'src/version.ts'))
  function source(version: unknown) {
    writeFileSync(join(web, 'package.json'), JSON.stringify({ type: 'module', version }))
  }
  source('0.1.0')
  const file = join(server, 'release.json')
  function read() {
    const script = `import * as app from './src/version.ts'; console.log(JSON.stringify(app))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: web, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  return { file, source, read }
}

test('a distribution reports its exact manifest to the guard, without merging different version and build pairs', t => {
  const { file, read } = fixture(t, false)
  for (const [version, build] of [['a', 'b-1-c'], ['a-5-b', 'c']]) {
    const content = JSON.stringify({ version, build }, null, 2) + '\n'
    writeFileSync(file, content)
    const result = read()
    assert.equal(result.version, `${version}+${build}`)
    assert.deepEqual(result.current, { source: 'package', version, build })
    assert.deepEqual(result.installed, { file, content })
  }
})

test('a Mac bundle never reports the Web package version for a missing or broken release manifest', t => {
  const { file, read } = fixture(t, true)
  for (const invalid of [undefined, '{', '{}', '{"version":"a"}', '{"version":"a+b","build":"c"}', '{"version":"a","build":"b+c"}']) {
    if (invalid !== undefined) writeFileSync(file, invalid)
    const result = read()
    assert.deepEqual(result.current, { source: 'package', version: null, build: null })
    assert.match(result.versionError, /release\.json/)
    assert.ok(result.installed.directory)
  }
  writeFileSync(file, JSON.stringify({ version: '0.7.0', build: '7875abbce1' }))
  assert.deepEqual(read().current, { source: 'package', version: '0.7.0', build: '7875abbce1' })
})

test('a checkout identifies itself and reports null for missing, empty and invalid Web versions', t => {
  const { read, source } = fixture(t, false)
  assert.deepEqual(read().current, { source: 'source', version: '0.1.0', build: null })
  for (const version of [undefined, '', '  ', 42, null]) {
    source(version)
    const result = read()
    assert.deepEqual(result.current, { source: 'source', version: null, build: null })
    assert.match(result.versionError, /package\.json/)
    assert.equal(result.installed, undefined)
  }
})
