/** Only this operation reads the signing identity. It neither installs dependencies nor publishes. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const signerDigest = '75ef370d4de9fc99d8b26a168bed9c256da8364d8b9fdb2be762ab42fc6a9978'
const nativePath = 'node_modules/node-pty/prebuilds/darwin-arm64'
const terminalPath = 'Contents/Resources/server/packages/oa/backend-core/terminal/lib/terminal-app'

function run(program, args, cwd) {
  return execFileSync(program, args, {
    cwd, env: { HOME: cwd, PATH: '/usr/bin:/bin' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function requirement(product, fingerprint) {
  if (!/^[A-F0-9]{40}$/.test(fingerprint)) throw new Error('Invalid certificate fingerprint')
  return `identifier "${product.identifier}" and certificate leaf = H"${fingerprint}"`
}

export function verifyApp(app, product, fingerprint) {
  const rule = requirement(product, fingerprint)
  const verify = (...args) => run('/usr/bin/codesign', args, app)
  verify('--verify', '--deep', '--strict', '--all-architectures', '-R', '=' + rule, app)
  const expected = 'designated => ' + rule.replace(fingerprint, fingerprint.toLowerCase())
  if (!verify('-d', '-r-', app).split('\n').includes(expected)) throw new Error('Unexpected designated requirement')
  const native = join(app, terminalPath, nativePath)
  for (const file of [join(app, 'Contents/Resources/server/node'), join(native, 'pty.node'), join(native, 'spawn-helper')]) {
    verify('--verify', '--strict', '-R', `=certificate leaf = H"${fingerprint}"`, file)
  }
}

export function signApp(work, product, time, fingerprint) {
  const signer = resolve(process.env.OA_RCODESIGN ?? '')
  if (createHash('sha256').update(readFileSync(signer)).digest('hex') !== signerDigest) throw new Error('Unexpected signing tool')
  const certificate = process.env.OA_MAC_SIGNING_P12
  const password = process.env.OA_MAC_SIGNING_P12_PASSWORD
  if (!certificate || !password) throw new Error('Missing signing identity')
  const app = join(work, product.productName + '.app')
  const terminal = join(app, terminalPath)
  const hash = () => run(process.execPath, [join(work, 'openatelier/apps/desktop/scripts/terminal-digest.mjs'), terminal], work)
  const rule = requirement(product, fingerprint)
  const keyDir = mkdtempSync(join(tmpdir(), 'oa-sign-'))
  try {
    const p12 = join(keyDir, 'identity.p12')
    const pass = join(keyDir, 'password')
    const dr = join(keyDir, 'requirement')
    writeFileSync(p12, Buffer.from(certificate, 'base64'), { mode: 0o600 })
    writeFileSync(pass, password, { mode: 0o600 })
    run('/usr/bin/csreq', ['-r', '=' + rule, '-b', dr], keyDir)
    function sign(file, more = []) {
      try {
        run(signer, ['sign', '--p12-file', p12, '--p12-password-file', pass, '--timestamp-url', 'none',
          '--signing-time', time, ...more, file], keyDir)
      } catch {
        throw new Error('Code signing failed')
      }
    }
    for (const file of ['pty.node', 'spawn-helper']) sign(join(terminal, nativePath, file))
    // The terminal copies these signed bytes on first use. Its manifest must cover the final native code.
    const digest = hash()
    writeFileSync(terminal + '.sha256', digest + '\n')
    sign(app, ['--code-requirements-file', 'Contents/MacOS/' + product.productName + ':' + dr,
      '--exclude', terminalPath + '/**'])
    if (hash() !== digest) throw new Error('The signed terminal differs from its manifest')
  } finally {
    rmSync(keyDir, { recursive: true, force: true })
  }
  verifyApp(app, product, fingerprint)
}

if (import.meta.main) {
  process.umask(0o077)
  const [folder, option, testFingerprint, ...extra] = process.argv.slice(2)
  const testing = option === '--test-certificate' && testFingerprint && !process.env.GITHUB_ACTIONS
  if (!folder || (option && !testing) || extra.length) throw new Error('Expected prepared directory')
  const product = JSON.parse(readFileSync(new URL('../product.json', import.meta.url), 'utf8'))
  const time = run('/usr/bin/git', ['show', '-s', '--format=%cI', 'HEAD'], process.cwd())
  signApp(resolve(folder), product, time, testing ? testFingerprint : product.certificateSha1)
}
