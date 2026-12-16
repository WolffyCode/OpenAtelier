/** Inspect the imported snapshot and every newly published product commit. */
import assert from 'node:assert/strict'
import { checkLedger, git, historyJoin } from './check-dsh-ledger.ts'
import { checkResolutions } from './check-dsh-resolutions.ts'

const upstream = '5cbf6b8d614020bb10f4c1343b0f26c61a40767f'
const snapshot = '7c1883ac0f4910512b76c20df72e9cf0e755e107'
const parent = 'c9324a1e36982ae86f03b490dba8226ad3dec295'
// The integrated alpha-2.0 commit and a reviewed commit from before that integration. Move both when alpha-2.0 is
// merged again: the reference must be reviewed and independent of the lock being checked, or it would check itself.
const resolutionBaseline = {
  alpha: 'ef6b1e08eb6f163155c0c72462eb43b23fde0a94',
  reviewed: 'ea9540dad1a92bc99f1824f212cac4119ba64928',
}
const join = historyJoin('HEAD')
assert.equal(git('show', '-s', '--format=%P', snapshot), parent)
assert.equal(git('diff', '--name-only', upstream, snapshot), 'vendor/cosmokit/README.md')
assert.equal(git('diff', '--ignore-space-at-eol', upstream, snapshot), '')
assert.equal(git('show', '-s', '--format=%P', join), `${upstream} ${snapshot}`)
assert.equal(git('rev-parse', `${join}^{tree}`), git('rev-parse', `${upstream}^{tree}`))

const sensitive = /\/Users\/(?!example\/)[\w.-]+\/|(?:gh[pousr]_|github_pat_|sk-)[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|token|password)\s*[:=]\s*['"][\w-]{20,}['"]|(?:company|internal)\.(?:local|corp)\b/i
const privatePath = /^(?:docs\/openatelier\/|\.claude\/|.*\/\.env(?:\.|$)|\.env(?:\.|$))|\.(?:pem|p12|key)$/i
const commits = git('rev-list', 'HEAD', '--not', '--remotes=origin', upstream, snapshot, join).split('\n').filter(Boolean)
for (const commit of commits) {
  const message = git('show', '-s', '--format=%B', commit)
  if (sensitive.test(message)) throw new Error(`Review commit message ${commit}`)
  const diff = ['diff', '--no-renames', '--diff-filter=AMT', `${commit}^`, commit]
  for (const file of git(...diff, '--name-only', '-z').split('\0').filter(Boolean)) {
    if (privatePath.test(file) || sensitive.test(file)) throw new Error(`Review path ${commit} ${file}`)
    const patch = git(...diff, '--no-ext-diff', '--no-textconv', '-U0', '--', file)
    if (/^Binary files /m.test(patch)) {
      if (!/^apps\/desktop\/oa-icons\/(?:alpha|beta|dev|release)\/icon\.(?:png|icns)$/.test(file)) {
        throw new Error(`Review binary source ${commit} ${file}`)
      }
      console.log(`Review application icon ${commit} ${file}`)
    }
    if (patch.split('\n').some(line => line.startsWith('+') && sensitive.test(line))) {
      throw new Error(`Review added text ${commit} ${file}`)
    }
  }
}
checkLedger()
const { problems } = checkResolutions(resolutionBaseline.alpha, resolutionBaseline.reviewed)
if (problems.length > 0) throw new Error(`Lock resolutions drifted:\n${problems.join('\n')}`)
console.log(`Checked snapshot, history, ${commits.length} product commits, ledger and lock resolutions`)
