/** One owner-authorized fast-forward publishes both refs, or neither. Only the branch launches CI. */
import { execFileSync } from 'node:child_process'
import { betaVersion, readNotes } from './assets.mjs'
import { repository } from '../src/updates/electron-updater/address.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const remote = git('remote', 'get-url', '--push', '--all', 'origin')
if (!['git@github.com:' + repository + '.git', 'https://github.com/' + repository + '.git'].includes(remote)) {
  throw new Error('Expected the upstream OpenAtelier remote')
}
if (git('status', '--porcelain')) throw new Error('Commit the intended Beta revision first')
const commit = git('rev-parse', 'HEAD')
const version = betaVersion()
readNotes(version)
const tag = 'refs/tags/oa-v3-beta-' + version
const branch = 'refs/heads/beta'
const [prior] = git('ls-remote', '--exit-code', 'origin', branch).split(/\s/)
git('merge-base', '--is-ancestor', prior, commit)
if (git('ls-remote', 'origin', tag)) throw new Error('Version tag already exists. Rerun the original workflow to retry.')
execFileSync('git', ['-c', 'push.followTags=false', 'push', '--atomic', 'origin', commit + ':' + branch, commit + ':' + tag], { stdio: 'inherit' })
