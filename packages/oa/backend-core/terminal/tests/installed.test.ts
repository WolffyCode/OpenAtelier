import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { installedFonts, installedShells } from '../src/installed.ts'

test('列出系统登记的和装在 PATH 里的 shell，不列打不开的，也不重复', (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-shells-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const name of ['fish', 'bash']) writeFileSync(join(root, name), '')
  chmodSync(join(root, 'fish'), 0o755)
  mkdirSync(join(root, 'nu'))
  const { shells, default: account } = installedShells({ PATH: `${root}:relative:/bin:${root}` })
  assert.equal(shells[0], account)
  assert.ok(shells.includes('/bin/zsh') && shells.includes('/bin/bash'))
  assert.deepEqual(shells.filter(path => path.startsWith(root)), [join(root, 'fish')])
  assert.equal(new Set(shells).size, shells.length)
  assert.ok(shells.every(path => existsSync(path)))
})

test('只列等宽字体，Monaco 第一，图标字体和系统内部字体不列', async () => {
  const fonts = await installedFonts()
  assert.equal(fonts[0], 'Monaco')
  assert.ok(fonts.includes('Menlo') && fonts.includes('Courier New'))
  assert.ok(!fonts.some(name => name.startsWith('.') || ['Helvetica', 'Symbols Nerd Font Mono', 'Osaka'].includes(name)))
  assert.equal(new Set(fonts).size, fonts.length)
})
