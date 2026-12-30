import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffLines, type EditDetail } from '../../src/client/views/thread/diff-lines.ts'

const marks = { added: '+', removed: '-', same: ' ', gap: '⋯', file: '#', note: '' }
const shown = (detail: Omit<EditDetail, 'type' | 'filePath'>) =>
  diffLines({ type: 'edit', filePath: 'a.ts', ...detail }).map(({ kind, text }) => marks[kind] + text)
const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => '第' + (from + i) + '行')

test('from the text before and after, only the changed lines and three around them stay', () => {
  const before = numbered(1, 300)
  const after = before.with(99, '改过').toSpliced(200, 1)
  assert.deepEqual(shown({ oldString: before.join('\n'), newString: after.join('\n') }), [
    ...numbered(97, 99).map(line => ' ' + line), '-第100行', '+改过', ...numbered(101, 103).map(line => ' ' + line),
    '⋯', ...numbered(198, 200).map(line => ' ' + line), '-第201行', ...numbered(202, 204).map(line => ' ' + line),
  ])
})

test('new, emptied, unchanged and missing text', () => {
  assert.deepEqual(shown({ newString: '甲\n乙' }), ['+甲', '+乙'])
  assert.deepEqual(shown({ oldString: '甲\n乙', newString: '' }), ['-甲', '-乙'])
  assert.deepEqual(shown({ oldString: '甲\r\n乙', newString: '甲\n乙' }), [])
  assert.deepEqual(shown({}), [])
  assert.deepEqual(shown({ oldString: '甲', newString: '甲\n' }), [' 甲', '+'])
})

test('what is shown always rebuilds both texts, also when they are too far apart to compare', () => {
  let seed = 7
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  for (let round = 0; round < 400; round++) {
    const pick = (length: number) => Array.from({ length }, () => 'abc'[random(3)]!)
    const before = pick(random(9))
    const after = pick(random(9))
    const lines = shown({ oldString: before.join('\n'), newString: after.join('\n') })
    if (before.join() === after.join()) {
      assert.deepEqual(lines, [])
      continue
    }
    if (lines.includes('⋯')) continue
    const side = (skipped: string) => lines.filter(line => line[0] !== skipped).map(line => line.slice(1)).join('\n')
    // Unchanged lines at either end can be left out.
    assert.ok(before.join('\n').includes(side('+')) && after.join('\n').includes(side('-')), JSON.stringify([before, after, lines]))
    assert.equal(before.length - side('+').split('\n').filter(Boolean).length, after.length - side('-').split('\n').filter(Boolean).length)
  }
  const far = shown({ oldString: numbered(1, 400).join('\n'), newString: numbered(1001, 1400).join('\n') })
  assert.deepEqual(far, [...numbered(1, 400).map(line => '-' + line), ...numbered(1001, 1400).map(line => '+' + line)])
})

test('a patch drops its headers but never a changed line that looks like one', () => {
  assert.deepEqual(shown({ unifiedDiff: [
    'diff --git a/q.sql b/q.sql', 'index 1..2 100644', '--- a/q.sql', '+++ b/q.sql',
    '@@ -1,3 +1,3 @@ 函数', ' select 1', '--- 旧注释', '+++ 新注释', ' from t',
    '@@ -20 +20 @@', '-末行', '\\ No newline at end of file', '+末行', '',
  ].join('\n') }), [' select 1', '--- 旧注释', '+++ 新注释', ' from t', '⋯', '-末行', '\\ No newline at end of file', '+末行'])
})

test('several files are told apart, and patches without line numbers or hunks are shown as they are', () => {
  const file = (name: string, ...lines: string[]) => [`diff --git a/${name} b/${name}`, 'new file mode 100644', '--- /dev/null', '+++ b/' + name, ...lines]
  assert.deepEqual(shown({ unifiedDiff: [...file('a 甲.ts', '@@ -0,0 +1 @@', '+甲'), ...file('b.ts', '@@ -0,0 +1 @@', '+乙')].join('\n') }),
    ['#a 甲.ts', '+甲', '#b.ts', '+乙'])
  assert.deepEqual(shown({ unifiedDiff: '@@\n 甲\n-乙\n@@\n+丙' }), [' 甲', '-乙', '⋯', '+丙'])
  assert.deepEqual(shown({ unifiedDiff: '-甲\n+乙' }), ['-甲', '+乙'])
})
