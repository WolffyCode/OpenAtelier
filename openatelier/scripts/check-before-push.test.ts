/** Run the push gate on the original font commit and on two isolated follow-up trees. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { git } from './check-dsh-ledger.ts'

test('allows the shipped fonts but rejects a new binary and a renamed font in the same directory', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'oa-push-fonts-'))
  t.after(() => { rmSync(cwd, { recursive: true, force: true }) })
  const env = {
    ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(git('rev-parse', '--git-common-dir'), 'objects'),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.org',
  }
  const run = (...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  const check = () => spawnSync(process.execPath, [resolve('openatelier/scripts/check-before-push.ts')], { cwd, env, encoding: 'utf8' })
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
  for (const name of ['other.bin', 'renamed.woff2']) {
    const path = directory + name
    run('read-tree', original)
    if (name === 'renamed.woff2') run('update-index', '--force-remove', latin)
    run('update-index', '--add', '--cacheinfo', '100644,' + font + ',' + path)
    const next = run('commit-tree', run('write-tree'), '-p', original, '-m', 'Unexpected binary')
    run('update-ref', 'HEAD', next)
    const rejected = check()
    assert.notEqual(rejected.status, 0)
    assert.ok(rejected.stderr.includes('Review binary source ' + next + ' ' + path), rejected.stderr)
  }
})
