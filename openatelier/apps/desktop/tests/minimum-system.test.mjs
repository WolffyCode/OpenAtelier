import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkMinimumSystem } from '../scripts/minimum-system.mjs'

test('a nested native helper above the declared system version blocks packaging', { skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'oa-minimum-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'Contents/Resources/nested')
  mkdirSync(dir, { recursive: true })
  const helper = join(dir, 'helper (GPU)')
  copyFileSync(process.execPath, helper)
  symlinkSync('nested', join(root, 'Contents/Resources/alias'))
  const min = execFileSync('/usr/bin/otool', ['-arch', 'arm64', '-l', process.execPath], { encoding: 'utf8' }).match(/minos ([\d.]+)/)?.[1]
  assert.ok(min)
  function set(version) {
    writeFileSync(join(root, 'Contents/Info.plist'),
      `<plist version="1.0"><dict><key>LSMinimumSystemVersion</key><string>${version}</string></dict></plist>`)
  }
  set(min)
  assert.equal(checkMinimumSystem(root), 1)
  set('10.0')
  assert.throws(() => checkMinimumSystem(root), /nested\/helper .*requires macOS .*above LSMinimumSystemVersion 10.0/)
})
