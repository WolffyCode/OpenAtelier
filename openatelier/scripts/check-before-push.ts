/** Inspect the imported snapshot and every newly published product commit. */
import assert from 'node:assert/strict'
import { checkLedger, git, historyJoin, resolutionBaseline } from './check-dsh-ledger.ts'
import { checkResolutions } from './check-dsh-resolutions.ts'
import { checkShownReasons } from './check-shown-reasons.ts'

checkShownReasons()

const upstream = '5cbf6b8d614020bb10f4c1343b0f26c61a40767f'
const snapshot = '7c1883ac0f4910512b76c20df72e9cf0e755e107'
const parent = 'c9324a1e36982ae86f03b490dba8226ad3dec295'
const join = historyJoin('HEAD')
assert.equal(git('show', '-s', '--format=%P', snapshot), parent)
assert.equal(git('diff', '--name-only', upstream, snapshot), 'vendor/cosmokit/README.md')
assert.equal(git('diff', '--ignore-space-at-eol', upstream, snapshot), '')
assert.equal(git('show', '-s', '--format=%P', join), `${upstream} ${snapshot}`)
assert.equal(git('rev-parse', `${join}^{tree}`), git('rev-parse', `${upstream}^{tree}`))

// Only these exact files match the versions in gen-third-party-notices.ts. Replacing a font requires
// reviewing its source, version and licence together with the new blob, even if its name stays the same.
const shellFontBlobs = new Map([
  // b7dc5e6351: Inter Latin for shell text, SIL OFL 1.1 (Inter-OFL.txt).
  ['packages/oa/shell/src/client/assets/fonts/inter-latin-wght-normal.woff2', '808ce167a5ad86f09a4989773cdab7a40d3bb590'],
  // b7dc5e6351: Inter Latin Extended for additional UI languages, SIL OFL 1.1 (Inter-OFL.txt).
  ['packages/oa/shell/src/client/assets/fonts/inter-latin-ext-wght-normal.woff2', '71eb703af7d8701cb490775a3d23bd5790b22863'],
  // b7dc5e6351: JetBrains Mono Latin for code, SIL OFL 1.1 (JetBrainsMono-OFL.txt).
  ['packages/oa/shell/src/client/assets/fonts/jetbrains-mono-latin-wght-normal.woff2', 'cd5102a44c763f1cfe9f2b199fd5d7257491c0dd'],
])

const sensitive = /\/Users\/(?!example\/)[\w.-]+\/|(?:gh[pousr]_|github_pat_|sk-)[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|token|password)\s*[:=]\s*['"][\w-]{20,}['"]|(?:company|internal)\.(?:local|corp)\b/i
const privatePath = /^(?:docs\/openatelier\/|\.claude\/|.*\/\.env(?:\.|$)|\.env(?:\.|$))|\.(?:pem|p12|key)$/i
const commits = git('rev-list', 'HEAD', '--not', '--remotes=origin', upstream, snapshot, join).split('\n').filter(Boolean)
for (const commit of commits) {
  const message = git('show', '-s', '--format=%B', commit)
  if (sensitive.test(message)) throw new Error(`Review commit message ${commit}`)
  const diff = ['diff', '--no-renames', '--diff-filter=AMT', `${commit}^`, commit]
  for (const file of git(...diff, '--name-only', '-z').split('\0').filter(Boolean)) {
    if (privatePath.test(file) || sensitive.test(file)) throw new Error(`Review path ${commit} ${file}`)
    const expectedBlob = shellFontBlobs.get(file)
    if (expectedBlob !== undefined) {
      const blob = git('rev-parse', '--verify', `${commit}:${file}`)
      if (blob !== expectedBlob) throw new Error(`Review binary source ${commit} ${file}`)
      console.log(`Review shell font ${commit} ${file}`)
      continue
    }
    const patch = git(...diff, '--no-ext-diff', '--no-textconv', '-U0', '--', file)
    if (/^Binary files /m.test(patch)) {
      if (/^apps\/desktop\/oa-icons\/(?:alpha|beta|dev|release)\/icon\.(?:png|icns)$/.test(file)) {
        console.log(`Review application icon ${commit} ${file}`)
      } else {
        throw new Error(`Review binary source ${commit} ${file}`)
      }
    }
    if (patch.split('\n').some(line => line.startsWith('+') && sensitive.test(line))) {
      throw new Error(`Review added text ${commit} ${file}`)
    }
  }
}
checkLedger()
const { alpha, reviewed } = resolutionBaseline
// A branch from before that integration has another lock, which nothing here describes.
const containsIntegration = git('merge-base', alpha, 'HEAD') === alpha
if (containsIntegration) {
  const { problems } = checkResolutions(alpha, reviewed, git('show', 'HEAD:pnpm-lock.yaml'))
  if (problems.length > 0) throw new Error(`Lock resolutions drifted:\n${problems.join('\n')}`)
}
console.log(`Checked snapshot, history, ${commits.length} product commits, ledger and lock resolutions`)
