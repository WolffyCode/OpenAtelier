/** Run with Node 24 in an isolated build environment. Optional argument filters the trial by test name. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '../../..')
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
const commit = git('rev-parse', '--verify', 'HEAD^{commit}').trim()
const build = git('rev-parse', '--short=10', commit).trim()
const workspace = git('show', commit + ':packages/oa/pnpm-workspace.yaml')
const packages = [...workspace.matchAll(/^  - ([a-z][a-z0-9-]*\/[a-z0-9-]+)$/gm)].map(([, dir]) => 'packages/oa/' + dir)
assert.ok(packages.includes('packages/oa/backend-core/terminal'))
assert.equal(process.platform, 'darwin')
assert.equal(process.versions.node.split('.')[0], '24')
assert.equal(process.env.PASEO_HOME, undefined)

const base = realpathSync(mkdtempSync(join(tmpdir(), 'oa-switch-')))
const archive = join(base, 'source.tar')
const server = join(base, 'server')
const other = join(base, 'other')

function pack(folder, version) {
  mkdirSync(folder, { mode: 0o700 })
  execFileSync('tar', ['-xf', archive, '-C', folder])
  const cwd = join(folder, 'packages/oa')
  const options = { cwd, stdio: 'inherit' }
  execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts'], options)
  execFileSync('pnpm', ['build'], options)
  copyFileSync(process.execPath, join(folder, 'node'))
  writeFileSync(join(folder, 'release.json'), JSON.stringify({ version, build }) + '\n')
}

const prepareIdle = process.argv[2] === '--prepare-idle'
let packed = false
try {
  console.log('打包提交', commit)
  git('archive', '--output=' + archive, commit, 'LICENSE', 'openatelier/apps/web', 'openatelier/apps/cli',
    'openatelier/scripts/v3', 'packages/oa/package.json', 'packages/oa/pnpm-lock.yaml',
    'packages/oa/pnpm-workspace.yaml', 'packages/oa/vitest.config.mjs', ...packages)
  pack(server, '1.0.0')
  pack(other, '1.0.1')
  if (prepareIdle) {
    // Build on a regular lane, then run only switch-idle.mjs on the waiting lane.
    rmSync(archive)
    console.log('待运行目录', base)
    packed = true
  } else {
    const filter = process.argv[2] ? ['--test-name-pattern=' + process.argv[2]] : []
    // Keep the driver executable outside the two installations being renamed.
    execFileSync(process.execPath, ['--test', '--test-reporter=tap', ...filter, 'server/openatelier/scripts/v3/switch-trial.mjs'], {
      cwd: base, stdio: 'inherit',
    })
  }
} finally {
  if (!packed) rmSync(base, { recursive: true, force: true })
}
