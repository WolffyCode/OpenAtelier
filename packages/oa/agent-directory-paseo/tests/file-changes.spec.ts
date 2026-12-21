/** One diff of several files, as the daemon joins them. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { changesIn } from '../src/file-changes.ts'
import { missingIn, toolDetail } from '../src/interactions.ts'

const first = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-one\n+two'
const second = 'diff --git a/docs/b c.md b/docs/b c.md\n--- a/docs/b c.md\n+++ b/docs/b c.md\n@@ -1 +1 @@\n-three\n+four'

test('each file keeps its own change, although the daemon names only the first', () => {
  assert.deepEqual(changesIn('src/a.ts', `${first}\n${second}\n`), [{ path: 'src/a.ts', diff: first }, { path: 'docs/b c.md', diff: second }])
})

test('a file made, taken away, moved, or changed without lines is still named', () => {
  const made = 'diff --git a/new b/new\n--- /dev/null\n+++ b/new\n@@ -0,0 +1 @@\n+x'
  const gone = 'diff --git a/old b/old\n--- a/old\n+++ /dev/null\n@@ -1 +0,0 @@\n-x'
  const moved = 'diff --git a/from b/to\nsimilarity index 100%\nrename from from\nrename to to'
  const mode = 'diff --git a/run me b/run me\nold mode 100644\nnew mode 100755'
  assert.deepEqual(changesIn('new', [made, gone, moved, mode].join('\n'))?.map(({ path, movedTo }) => [path, movedTo]), [
    ['new', undefined], ['old', undefined], ['from', 'to'], ['run me', undefined],
  ])
  // A line of the content is never taken for the file's name.
  const tricky = 'diff --git a/x b/x\nold mode 1\n@@ -1 +1 @@\n--- a/other\n+++ b/other'
  assert.deepEqual(changesIn('x', `${tricky}\n${first}`)?.map(({ path }) => path), ['x', 'src/a.ts'])
})

test('files that cannot be told apart can only be refused, and the history shows the diff whole', () => {
  const nameless = 'diff --git x\nBinary files differ'
  for (const unifiedDiff of [`${first}\n${nameless}`, `lead\n${first}\n${second}`]) {
    const detail = { type: 'edit', filePath: 'src/a.ts', unifiedDiff } as const
    assert.equal(changesIn('src/a.ts', unifiedDiff), undefined)
    assert.equal(missingIn(detail), 'The changes do not say which files they are of')
    assert.deepEqual(toolDetail({ name: 'Edit' }, detail, {}), { kind: 'files', changes: [{ path: 'src/a.ts', diff: unifiedDiff }] })
  }
  const single = { type: 'edit', filePath: 'src/a.ts', unifiedDiff: '@@ -1 +1 @@\n-a\n+b' } as const
  assert.equal(missingIn(single), undefined)
})
