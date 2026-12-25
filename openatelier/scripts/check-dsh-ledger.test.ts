/** Exercise the ledger using isolated Git objects and a temporary index. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { checkCommit, git, historyJoin } from './check-dsh-ledger.ts'

test('checks both cumulative changes and transient commits after the snapshot merge', () => {
  const folder = mkdtempSync(join(tmpdir(), 'oa-ledger-'))
  const env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(git('rev-parse', '--git-common-dir'), 'objects'),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.org' }
  const run = (...args: string[]) => execFileSync('git', args, { cwd: folder, env, encoding: 'utf8' }).trim()
  const verify = (...flags: string[]) => execFileSync(process.execPath, [resolve('openatelier/scripts/check-dsh-ledger.ts'), ...flags], { cwd: folder, env, stdio: 'pipe' })
  const put = (name: string, value: string) => {
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: folder, env, input: value, encoding: 'utf8' }).trim()
    run('update-index', '--add', '--cacheinfo', `100644,${blob},${name}`)
  }
  const commit = (subject: string, incoming?: string) => {
    const parents = incoming ? ['-p', incoming] : []
    const next = run('commit-tree', run('write-tree'), '-p', 'HEAD', ...parents, '-m', subject)
    run('update-ref', 'HEAD', next)
    return next
  }
  const ledger = 'openatelier/dsh-ledger.md'
  const start = historyJoin('HEAD')
  const base = git('rev-parse', `${start}^1`)
  const header = `上次合入的 DSH 提交：\`${base}\`\n`
  assert.ok(readFileSync(ledger, 'utf8').includes('## 生成物'))
  run('init', '-q')
  run('update-ref', 'HEAD', start)
  run('read-tree', start)
  put(ledger, header)
  commit('chore: ledger')
  assert.throws(() => verify(), /Upstream CI/)
  for (const path of run('ls-files', '.github', '.gitlab-ci.yml').split('\n')) run('update-index', '--force-remove', path)
  let text = header + '## 删除\n| 0307-C1 | `.github/` | CI |\n| 0307-C1 | `.gitlab-ci.yml` | CI |\n'
  put(ledger, text)
  commit('dsh: CI 0307-C1')
  verify()
  put('packages/oa/identity/package.json', '{}')
  put('pnpm-lock.yaml', 'fixture')
  text += '## 生成物\n| 0307-P1 | `pnpm-lock.yaml` | identity |\n'
  put(ledger, text)
  const good = commit('feat: identity 0307-P1')
  verify()
  // What passed is kept and not checked again; a commit that fails is not kept, so it fails every time.
  const kept = () => {
    const records = readdirSync(join(folder, '.git/openatelier-ledger'))
    assert.equal(records.length, 1)
    return readFileSync(join(folder, '.git/openatelier-ledger', String(records[0])), 'utf8')
  }
  const passed = kept()
  assert.ok(passed.includes(`commit ${good}\n`))
  verify()
  assert.equal(kept(), passed)
  put('packages/client/unlisted.ts', 'export {}')
  commit('feat: an upstream edit without its row')
  assert.throws(() => verify(), /expected dsh: for/u)
  assert.throws(() => verify(), /expected dsh: for/u)
  assert.equal(kept(), passed)
  run('update-ref', 'HEAD', good)
  run('update-index', '--force-remove', 'packages/client/unlisted.ts')
  // A union merge can keep one row twice; the second copy is named with its line.
  const lockRow = '| 0307-P1 | `pnpm-lock.yaml` | identity |\n'
  put(ledger, text + lockRow)
  commit('feat: identity again 0307-P1')
  const lockLine = String((text + lockRow).split('\n').length - 1)
  assert.throws(() => verify(), new RegExp(`Duplicate ledger row at line ${lockLine} \\(first at line ${String(Number(lockLine) - 1)}\\)`, 'u'))
  run('update-ref', 'HEAD', good)
  put(ledger, text)
  const source = 'packages/client/ui-layout/src/client/theme-presenter.ts'
  const config = JSON.parse(run('show', 'HEAD:.jscpd.json')) as { ignore: string[] }
  const customization = text + '## 定制\n| 0310-D6 | `.jscpd.json` | theme |\n'
  const migration = `## 迁走\n| ${source} | 重写接手 | @openatelier/shell | ${base.slice(0, 8)} | ${source} | 0310-D6 |\n`
  const checkMigration = (rows: string, extra: string[]) => {
    run('update-ref', 'HEAD', good)
    put('.jscpd.json', JSON.stringify({ ...config, ignore: [...config.ignore, ...extra] }))
    put(ledger, customization + rows)
    commit('dsh: theme 0310-D6')
    verify()
  }
  checkMigration(migration, [source])
  assert.throws(() => checkMigration('', [source]), /Unrecorded ignore/)
  assert.throws(() => checkMigration(migration, []), /Missing or repeated ignore/)
  assert.throws(() => checkMigration(migration, [source, 'packages/**']), /Unrecorded ignore/)
  assert.throws(() => checkMigration(migration.replace('重写接手', 'unknown'), [source]), /Invalid migration row/)
  assert.throws(() => checkMigration(migration.replaceAll(source, 'missing.ts'), ['missing.ts']), /Unknown copied source/)
  run('update-ref', 'HEAD', good)
  run('read-tree', good)
  put('unexpected.ts', 'temporary')
  commit('feat: temporary')
  run('update-index', '--force-remove', 'unexpected.ts')
  commit('feat: undo')
  assert.throws(() => verify(), /expected dsh:/)
  run('update-ref', 'HEAD', good)
  const license = run('show', 'HEAD:LICENSE')
  run('update-index', '--force-remove', 'LICENSE')
  put('COPYING', license)
  text += '## 删除\n| 0307-R1 | `LICENSE` | moved |\n'
  put(ledger, text)
  commit('dsh: rename 0307-R1')
  assert.throws(() => verify(), /missing ledger change for COPYING/)
  run('update-ref', 'HEAD', good)
  text += '## 定制\n| 0307-R1 | `COPYING` | moved |\n'
  put(ledger, text)
  const renamed = commit('dsh: rename 0307-R1')
  verify()
  run('read-tree', base)
  put('.github/workflows/new.yml', 'name: upstream')
  const incoming = run('commit-tree', run('write-tree'), '-p', base, '-m', 'upstream')
  run('read-tree', renamed)
  text = text.replace(base, incoming)
  put(ledger, text)
  put('.github/workflows/new.yml', 'name: upstream')
  commit('dsh: 合并 DeepSeek Harness upstream', incoming)
  assert.throws(() => verify(), /Upstream CI/)
  run('update-ref', 'HEAD', renamed)
  run('update-index', '--force-remove', '.github/workflows/new.yml')
  put(ledger, text.slice(0, text.indexOf('## 定制')))
  commit('dsh: 合并 DeepSeek Harness upstream', incoming)
  assert.throws(() => verify(), /Unlisted A COPYING/)
  run('update-ref', 'HEAD', renamed)
  put(ledger, text)
  const merged = commit('dsh: 合并 DeepSeek Harness upstream', incoming)
  verify()
  // An OpenAtelier merge: what it brings in is checked commit by commit, the merge itself only for its resolution.
  const branch = (from: string, subject: string, files: Record<string, string>) => {
    run('update-ref', 'HEAD', from)
    run('read-tree', from)
    for (const [name, value] of Object.entries(files)) put(name, value)
    return commit(subject)
  }
  const side = branch(merged, 'feat: side', { 'packages/oa/identity/side.ts': 'side' })
  const main = branch(merged, 'feat: main line', { 'packages/oa/identity/main.ts': 'main' })
  const mergeWith = (incomingSide: string, files: Record<string, string>) => {
    run('update-ref', 'HEAD', main)
    run('read-tree', '-m', main, incomingSide)
    run('read-tree', main)
    put('packages/oa/identity/side.ts', 'side')
    for (const [name, value] of Object.entries(files)) put(name, value)
    return commit('feat: 0313 合并 side', incomingSide)
  }
  mergeWith(side, {})
  verify()
  const upstreamFile = 'packages/client/ui-layout/README.md'
  mergeWith(side, { [upstreamFile]: 'slipped in by the merge' })
  assert.throws(() => verify(), /merge resolution without ledger change for packages\/client\/ui-layout\/README\.md/)
  const sideWithUpstream = branch(side, 'feat: side touches upstream', { [upstreamFile]: 'unrecorded' })
  mergeWith(sideWithUpstream, { [upstreamFile]: 'unrecorded' })
  assert.throws(() => verify(), /expected dsh: for packages\/client\/ui-layout\/README\.md/)
  // A merge not committed yet is checked the same way from the index.
  const pendingMerge = (incomingSide: string) => {
    run('update-ref', 'HEAD', main)
    run('read-tree', main)
    put('packages/oa/identity/side.ts', 'side')
    writeFileSync(join(folder, '.git/MERGE_HEAD'), incomingSide + '\n')
  }
  pendingMerge(side)
  verify('--cached')
  put(upstreamFile, 'slipped in by the merge')
  assert.throws(() => verify('--cached'), /merge resolution without ledger change for packages\/client\/ui-layout\/README\.md/)
  pendingMerge(sideWithUpstream)
  assert.throws(() => verify('--cached'), /expected dsh: for packages\/client\/ui-layout\/README\.md/)
  rmSync(join(folder, '.git/MERGE_HEAD'))
  // Two OpenAtelier lines keep the newer upstream, whichever side integrated it.
  const mergeLines = (first: string, second: string, tree: string) => {
    run('update-ref', 'HEAD', first)
    run('read-tree', tree)
    return commit('feat: merge the other line', second)
  }
  mergeLines(merged, side, side)
  verify()
  mergeLines(renamed, side, side)
  verify()
  // Lines that integrated upstreams of different histories cannot be reconciled by a merge.
  run('read-tree', base)
  const otherUpstream = run('commit-tree', run('write-tree'), '-p', base, '-m', 'another upstream')
  run('update-ref', 'HEAD', renamed)
  run('read-tree', renamed)
  put(ledger, text.replace(incoming, otherUpstream))
  const diverged = commit('dsh: 合并 DeepSeek Harness another upstream', otherUpstream)
  verify()
  mergeLines(merged, diverged, merged)
  assert.throws(() => verify(), /Diverged upstream/)
  // Anything else merged in still has to be an upstream merge.
  mergeLines(merged, incoming, merged)
  assert.throws(() => verify(), /Unexpected merge/)
})

const forgiven = '2e61a95ce189ba72e2ccccba45f6af1f857ecb6a'

test('lets the one commit through that was merged without its ledger change', () => {
  assert.doesNotThrow(() => { checkCommit(forgiven) })
})

test('refuses the same edit without a ledger change in any other commit', () => {
  const folder = mkdtempSync(join(tmpdir(), 'oa-ledger-'))
  const objects = resolve(git('rev-parse', '--git-common-dir'), 'objects')
  const env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.org' }
  const run = (...args: string[]) => execFileSync('git', args, { cwd: folder, env, encoding: 'utf8' }).trim()
  try {
    run('init', '-q')
    const again = run('commit-tree', `${forgiven}^{tree}`, '-p', `${forgiven}^`, '-m', run('show', '-s', '--format=%B', forgiven))
    assert.notEqual(again, forgiven)
    const script = resolve('openatelier/scripts/check-dsh-ledger.ts')
    const check = `import(${JSON.stringify(script)}).then(({ checkCommit }) => { checkCommit(${JSON.stringify(again)}) })`
    assert.throws(() => execFileSync(process.execPath, ['-e', check], { cwd: folder, env, stdio: 'pipe' }), /upstream edits require a ledger update/u)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
