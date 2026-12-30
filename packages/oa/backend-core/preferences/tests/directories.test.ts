import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { openPreferences } from '../src/index.ts'

test('two readers see the same ten real directories in last-opened order, including after restart', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-prefs-'))
  t.after(() => rmSync(root, { recursive: true }))
  const paths = Array.from({ length: 12 }, (_, i) => join(root, '项目 ' + i))
  for (const path of paths) mkdirSync(path)
  const { directories, openedTerminal } = openPreferences(root)
  const snapshots: string[][] = []
  const second: string[][] = []
  const subscribe = (target: string[][]) => directories.subscribe(() => target.push(directories.getSnapshot().paths), assert.fail)
  const a = subscribe(snapshots)
  const b = subscribe(second)
  try {
    assert.deepEqual(directories.getSnapshot().paths, [])
    const file = join(root, 'preferences.json')
    assert.equal(existsSync(file), false)
    for (const path of paths) openedTerminal(path)
    openedTerminal(paths[11]!)
    openedTerminal(file)
    openedTerminal(join(root, 'absent'))
    assert.equal(snapshots.length, 12)
    assert.deepEqual(snapshots.at(-1), paths.slice(2).reverse())
    openedTerminal(paths[6]!)
    const expected = [paths[6]!, ...paths.slice(2).reverse().filter(path => path !== paths[6])]
    assert.deepEqual(snapshots.at(-1), expected)
    assert.deepEqual(second, snapshots)
    assert.deepEqual(openPreferences(root).directories.getSnapshot().paths, expected)
    const saved = readFileSync(file)
    rmSync(paths[6]!, { recursive: true })
    await t.waitFor(() => assert.deepEqual(snapshots.at(-1), expected.slice(1)))
    await t.waitFor(() => assert.deepEqual(second, snapshots))
    assert.deepEqual(readFileSync(file), saved)
    assert.deepEqual(openPreferences(root).directories.getSnapshot().paths, expected.slice(1))
    assert.deepEqual(readFileSync(file), saved)
    openedTerminal(paths[1]!)
    const pruned = [paths[1]!, ...expected.slice(1)]
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).data.records.terminalDirectories, pruned)
    assert.deepEqual(second.at(-1), pruned)
    assert.deepEqual(snapshots.at(-1), pruned)
  } finally { a(); b() }
})

test('a broken preferences file is preserved', (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-prefs-'))
  t.after(() => rmSync(root, { recursive: true }))
  const file = join(root, 'preferences.json')
  writeFileSync(file, '{', { mode: 0o600 })
  const preferences = openPreferences(root)
  assert.throws(() => preferences.openedTerminal(root), { code: 'oa:error.invalid' })
  assert.equal(readFileSync(file, 'utf8'), '{')
})

test('a transient directory error never removes a saved choice on read, subscribe, restart or another opening', (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-prefs-'))
  const file = join(root, 'preferences.json')
  const { statSync } = fs
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    rmSync(root, { recursive: true })
  })
  const paths = Array.from({ length: 10 }, (_, i) => join(root, String(i)))
  const prefs = openPreferences(root)
  for (const path of paths) {
    mkdirSync(path)
    prefs.openedTerminal(path)
  }
  const bytes = readFileSync(file)
  let once = ''
  t.mock.method(fs, 'statSync', ((...args: Parameters<typeof statSync>) => {
    if (args[0] === paths[8] && once) {
      const code = once
      once = ''
      throw Object.assign(new Error('temporary failure'), { code })
    }
    return statSync(...args)
  }) as typeof statSync)
  syncBuiltinESMExports()
  once = 'EIO'
  prefs.directories.getSnapshot()
  assert.equal(once, '')
  assert.deepEqual(readFileSync(file), bytes)
  once = 'EACCES'
  const off = prefs.directories.subscribe(() => {}, assert.fail)
  off()
  assert.deepEqual(readFileSync(file), bytes)
  const expected = paths.toReversed()
  assert.deepEqual(prefs.directories.getSnapshot().paths, expected)
  assert.deepEqual(openPreferences(root).directories.getSnapshot().paths, expected)
  once = 'EIO'
  prefs.openedTerminal(paths[5]!)
  assert.equal(once, '')
  assert.deepEqual(openPreferences(root).directories.getSnapshot().paths, [paths[5], ...expected.filter(path => path !== paths[5])])
})

test('paths replaced by files or blocked by a non-directory are pruned only on the next opening', (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-prefs-'))
  t.after(() => rmSync(root, { recursive: true }))
  const parent = join(root, 'parent')
  const child = join(parent, 'child')
  const file = join(root, 'preferences.json')
  mkdirSync(child, { recursive: true })
  const prefs = openPreferences(root)
  prefs.openedTerminal(parent)
  prefs.openedTerminal(child)
  const before = readFileSync(file)
  rmSync(parent, { recursive: true })
  writeFileSync(parent, 'plain file')
  assert.deepEqual(prefs.directories.getSnapshot().paths, [])
  assert.deepEqual(readFileSync(file), before)
  prefs.openedTerminal(root)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).data.records.terminalDirectories, [root])
})
