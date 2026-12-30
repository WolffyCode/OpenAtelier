/** The updater consumes a versioned ZIP and one mutable stable-mac.yml. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, createReadStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { verifyApp } from './sign.mjs'
import { macUpdateConfig, packagedUpdateFeed } from './packaged-update-feed.mjs'
import { archiveName, archiveUrl, manifest, repository } from '../src/updates/electron-updater/address.mjs'

export { archiveName, manifest }
const sums = 'SHA256SUMS'
export function versionOf(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      !version.split('.').every(part => Number.isSafeInteger(Number(part)))) throw new Error('Expected a three-part version')
  return version
}

export function betaVersion() {
  return versionOf(JSON.parse(readFileSync(new URL('../product.json', import.meta.url), 'utf8')).betaVersion)
}

export function requireBetaPush(env) {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_EVENT_NAME !== 'push' ||
      env.GITHUB_REF !== 'refs/heads/beta' || env.GITHUB_REF_PROTECTED !== 'true' || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA)) {
    throw new Error('Expected a protected Beta branch push')
  }
}

export function readNotes(version, directory = new URL('../release-notes/', import.meta.url)) {
  const file = new URL(version + '.md', directory)
  if (!lstatSync(file).isFile()) throw new Error('Expected a regular release notes file')
  const notes = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)).trim().replaceAll('\r\n', '\n')
  if (!notes.split('\n').every(line => /^- \S/u.test(line))) throw new Error('Expected one release note per bullet')
  return notes
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Recompute both digests over the exact bytes delivered to the updater. */
export async function describe(folder, version, notes, local = false) {
  const url = local ? archiveName(version) : archiveUrl(version)
  const name = archiveName(version)
  const zip = join(folder, name)
  const stat = lstatSync(zip)
  if (!stat.isFile() || !stat.size) throw new Error('Missing regular ZIP')
  const sha = createHash('sha256')
  const integrity = createHash('sha512')
  for await (const chunk of createReadStream(zip)) {
    sha.update(chunk)
    integrity.update(chunk)
  }
  const digest = sha.digest('hex')
  const sha512 = integrity.digest('base64')
  const yaml = `version: ${version}
releaseNotes: ${JSON.stringify(notes)}
files:
  - url: ${url}
    sha512: ${sha512}
    size: ${stat.size}
path: ${url}
sha512: ${sha512}
`
  const checksums = `${digest}  ${name}\n${sha256(yaml)}  ${manifest}\n`
  return { name, zip, size: stat.size, digest, yaml, checksums }
}

export async function verifyAssets(folder, version, expected, notes) {
  const assets = await describe(folder, version, notes)
  if (assets.digest !== expected) throw new Error('ZIP does not match the signing job')
  for (const [name, content] of [[manifest, assets.yaml], [sums, assets.checksums]]) {
    const path = join(folder, name)
    if (!lstatSync(path).isFile() || readFileSync(path, 'utf8') !== content) throw new Error('Wrong ' + name)
  }
  return assets
}

function checkBuild(app, version, commit, product) {
  const resources = join(app, 'Contents/Resources')
  const release = JSON.parse(readFileSync(join(resources, 'server/release.json'), 'utf8'))
  const client = JSON.parse(readFileSync(join(resources, 'app/package.json'), 'utf8'))
  const plist = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(app, 'Contents/Info.plist')], { encoding: 'utf8' })
  if (!/^[a-f0-9]{40}$/.test(commit) || release.build !== commit.slice(0, 10) ||
      release.version !== version || client.version !== version || plist.trim() !== version) {
    throw new Error('Application differs from tag or commit')
  }
  const backend = JSON.parse(readFileSync(join(resources, 'server/packages/oa/backend-core/configuration/package.json'), 'utf8'))
  if (backend.oaChannel !== 'beta' || product.channel !== 'beta' || client.name !== product.name ||
      client.productName !== product.productName) throw new Error('Unexpected application channel')
  const config = readFileSync(join(resources, 'app-update.yml'), 'utf8')
  if (config !== macUpdateConfig(packagedUpdateFeed(false), product.identifier)) {
    throw new Error('Unexpected update source')
  }
}

if (import.meta.main) {
  const [prepared, destination, option, testFingerprint, ...extra] = process.argv.slice(2)
  const testing = option === '--test-certificate' && testFingerprint && !process.env.GITHUB_ACTIONS
  if (!destination || (option && !testing) || extra.length) throw new Error('Expected prepared and output directories')
  if (!testing) requireBetaPush(process.env)
  const version = betaVersion()
  const notes = readNotes(version)
  const product = JSON.parse(readFileSync(new URL('../product.json', import.meta.url), 'utf8'))
  const fingerprint = testing ? testFingerprint : product.certificateSha1
  const base = product.productName + '.app'
  const app = resolve(prepared, base)
  checkBuild(app, version, process.env.GITHUB_SHA, product)
  verifyApp(app, product, fingerprint)
  mkdirSync(destination, { mode: 0o700 })
  const zip = resolve(destination, archiveName(version))
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--norsrc', '--noextattr', '--noqtn', app, zip])
  const unpacked = mkdtempSync(join(tmpdir(), 'oa-verify-'))
  try {
    execFileSync('/usr/bin/ditto', ['-xk', zip, unpacked])
    verifyApp(join(unpacked, base), product, fingerprint)
    checkBuild(join(unpacked, base), version, process.env.GITHUB_SHA, product)
  } finally {
    rmSync(unpacked, { recursive: true, force: true })
  }
  const { yaml, checksums, digest } = await describe(destination, version, notes)
  writeFileSync(join(destination, manifest), yaml, { flag: 'wx' })
  writeFileSync(join(destination, sums), checksums, { flag: 'wx' })
  console.log('Verified application and extracted ZIP', version, fingerprint, digest)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nsha256=${digest}\n`)
}
