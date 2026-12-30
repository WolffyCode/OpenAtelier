/** Assemble and sign one immutable macOS arm64 build from a Git commit. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { signApp } from './sign.mjs'
import { join, resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '../../../..')
const args = process.argv.slice(2)
const preparing = args[0] === '--prepare'
if (preparing) args.shift()
const [ref, version, destination, option, testFingerprint, ...extra] = args
const testing = option === '--test-certificate' && /^[A-F0-9]{40}$/.test(testFingerprint ?? '')
if (!ref || !destination || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
    (option !== undefined && !testing) || extra.length) {
  throw new Error('pack.mjs [--prepare] <commit> <version> <new-directory> [--test-certificate SHA1]')
}
if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.version !== 'v24.23.0') {
  throw new Error('Requires macOS arm64 and Node 24.23.0')
}
process.umask(0o077)
if (testing && process.env.GITHUB_ACTIONS) throw new Error('Test identities are local only')
if (preparing && (process.env.OA_MAC_SIGNING_P12 || process.env.OA_MAC_SIGNING_P12_PASSWORD)) {
  throw new Error('Build must run without a signing identity')
}
const tools = {}
for (const name of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'COREPACK_HOME', 'COREPACK_ENABLE_NETWORK',
  'OA_PNPM_STORE', 'OA_PNPM_CACHE', 'OA_OFFLINE', 'https_proxy', 'HTTPS_PROXY', 'NO_PROXY', 'no_proxy']) {
  if (process.env[name]) tools[name] = process.env[name]
}
function run(command, args, options) {
  return execFileSync(command, args, { cwd: repo, env: tools, encoding: 'utf8', ...options })?.trim()
}
function tool(name, digest) {
  const file = resolve(process.env[name] ?? '')
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== digest) throw new Error('Unexpected ' + name)
  return file
}

const nodeDigest = createHash('sha256').update(readFileSync(process.execPath)).digest('hex')
if (nodeDigest !== '894ae01870116658d6b7e55b0af48100b27f2929cd42a9da3b75be23efa7197e') throw new Error('Unexpected Node executable')
const electron = tool('OA_ELECTRON_ZIP', '0bed9868a3074ec80af72d15c022a17e74aec52bd7057d207f33d48a6bf0f43b')
const commit = run('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
const time = run('git', ['show', '-s', '--format=%cI', commit])
const destinationRoot = resolve(destination)
mkdirSync(destinationRoot, { mode: 0o700 })
const work = mkdtempSync(join(destinationRoot, '.build-'))
const desktop = join(work, 'openatelier/apps/desktop')
try {
  const workspace = run('git', ['show', commit + ':packages/oa/pnpm-workspace.yaml'])
  const packages = [...workspace.matchAll(/^  - ([a-z][a-z0-9-]*\/[a-z0-9-]+)$/gm)].map(row => 'packages/oa/' + row[1])
  const archive = join(work, 'source.tar')
  run('git', ['archive', '-o', archive, commit, '--', 'LICENSE', 'openatelier/apps', 'openatelier/scripts/v3',
    'packages/oa/package.json', 'packages/oa/pnpm-workspace.yaml', 'packages/oa/pnpm-lock.yaml', 'packages/oa/vitest.config.mjs', ...packages])
  run('tar', ['-xf', archive, '-C', work])
  const product = JSON.parse(readFileSync(join(desktop, 'product.json'), 'utf8'))
  const fingerprint = testing ? testFingerprint : product.certificateSha1
  if (!/^[A-F0-9]{40}$/.test(fingerprint)) throw new Error('Invalid certificate fingerprint')
  const app = join(work, product.productName + '.app')
  run(process.execPath, [join(desktop, 'scripts/assemble.mjs'), version, commit, electron, testing ? 'test' : 'release', process.env.OA_TEST_FEED ?? '', ...(preparing ? ['--check'] : [])], { cwd: work, stdio: 'inherit', encoding: undefined })
  if (preparing) {
    renameSync(work, join(destinationRoot, 'prepared'))
  } else {
    signApp(work, product, time, fingerprint)
    renameSync(app, join(destinationRoot, product.productName + '.app'))
  }
  console.log(version, commit, destinationRoot)
} finally { rmSync(work, { recursive: true, force: true }) }
