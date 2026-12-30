import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import test from 'node:test'

test('two valid signatures do not hide a mode change on the application itself', { skip: process.platform !== 'darwin' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'oa-compare-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const first = join(root, 'First.app')
  const second = join(root, 'Second.app')
  mkdirSync(join(first, 'Contents/MacOS'), { recursive: true })
  copyFileSync('/usr/bin/true', join(first, 'Contents/MacOS/Check'))
  writeFileSync(join(first, 'Contents/Info.plist'), `<plist version="1.0"><dict>
    <key>CFBundleExecutable</key><string>Check</string>
    <key>CFBundleIdentifier</key><string>local.oa.compare</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleVersion</key><string>1</string>
  </dict></plist>`)
  execFileSync('/usr/bin/codesign', ['-fs', '-', '--timestamp=none', first])
  execFileSync('/bin/cp', ['-pR', first, second])
  for (const path of [first, second]) chmodSync(path, 0o755)
  const compare = () => spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/compare.mjs'), first, second], { encoding: 'utf8' })
  const baseline = compare()
  assert.equal(baseline.status, 0, baseline.stderr)
  chmodSync(second, 0o700)
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', second])
  const result = compare()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /1 differences:\n\./)
})
