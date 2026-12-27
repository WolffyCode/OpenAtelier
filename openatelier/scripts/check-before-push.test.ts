/** Run the push gate on the original font commit and on isolated follow-up trees. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { suiteProblems } from './check-before-push.ts'
import { git } from './check-dsh-ledger.ts'

test('allows the shipped fonts but rejects new, renamed and replaced files in the same directory', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'oa-push-fonts-'))
  t.after(() => { rmSync(cwd, { recursive: true, force: true }) })
  const env = {
    ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(git('rev-parse', '--git-common-dir'), 'objects'),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.org',
  }
  const run = (...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  const checker = pathToFileURL(resolve('openatelier/scripts/check-before-push.ts')).href
  const history = `import { checkHistory } from ${JSON.stringify(checker)}; checkHistory()`
  const check = () => spawnSync(process.execPath, ['--input-type=module', '--eval', history], { cwd, env, encoding: 'utf8' })
  const directory = 'packages/oa/shell/src/client/assets/fonts/'
  const latin = directory + 'inter-latin-wght-normal.woff2'
  const original = git('log', '-1', '--diff-filter=A', '--format=%H', '--', latin)
  run('init', '-q')
  run('update-ref', 'refs/remotes/origin/base', original + '^')
  run('update-ref', 'HEAD', original)
  const accepted = check()
  assert.equal(accepted.status, 0, accepted.stderr)
  const fonts = git('diff', '--name-only', original + '^', original, '--', directory + '*.woff2').split('\n')
  assert.equal(fonts.length, 3)
  for (const file of fonts) {
    assert.ok(accepted.stdout.includes('Review shell font ' + original + ' ' + file))
  }
  const font = run('rev-parse', original + ':' + latin)
  const replacement = execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd, env, input: Buffer.alloc(4096), encoding: 'utf8',
  }).trim()
  const variants = [
    { path: directory + 'other.bin', blob: replacement, rename: false },
    { path: directory + 'renamed.woff2', blob: font, rename: true },
    { path: latin, blob: replacement, rename: false },
  ]
  for (const { path, blob, rename } of variants) {
    run('read-tree', original)
    if (rename) run('update-index', '--force-remove', latin)
    run('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path)
    const next = run('commit-tree', run('write-tree'), '-p', original, '-m', 'Unexpected binary')
    run('update-ref', 'HEAD', next)
    const rejected = check()
    assert.notEqual(rejected.status, 0, path)
    assert.ok(rejected.stderr.includes('Review binary source ' + next + ' ' + path), rejected.stderr)
  }
})

test('identifies the failing push suite and refuses to skip a missing file', () => {
  const forwarding = { name: 'packages/oa/backend/tests/forward.spec.ts', status: 'passed' }
  const commands = { name: 'packages/oa/oa-cli/tests/ownership.spec.ts', status: 'passed' }
  assert.deepEqual(suiteProblems([forwarding, commands]), [])
  for (const [bad, good] of [[forwarding, commands], [commands, forwarding]] as const) {
    for (const results of [[good], [good, { ...bad, status: 'failed' }]]) {
      const failures = suiteProblems(results)
      assert.equal(failures.length, 1)
      assert.ok(failures[0]?.startsWith(bad.name))
    }
  }
})
