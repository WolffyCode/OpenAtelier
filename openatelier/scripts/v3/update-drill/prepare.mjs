/** Two disposable applications made from the same prepared tree. Nothing here is a release asset. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes, X509Certificate } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { archiveName, describe, readNotes } from '../../../apps/desktop/scripts/assets.mjs'
import { packagedUpdateFeed, writeMacOSAppUpdateConfig } from '../../../apps/desktop/scripts/packaged-update-feed.mjs'
import { signApp } from '../../../apps/desktop/scripts/sign.mjs'

export const from = '0.8.0'
export const to = '0.8.1'
export const note = '验证自动安装和终端接续'

function run(binary, args, cwd) {
  execFileSync(binary, args, { cwd, stdio: 'pipe', timeout: 180_000 })
}

function identity(root) {
  const keys = join(root, 'keys')
  mkdirSync(keys)
  const password = randomBytes(32).toString('hex')
  try {
    writeFileSync(join(keys, 'password'), password)
    writeFileSync(join(keys, 'openssl.cnf'), [
      '[req]', 'distinguished_name=dn', 'prompt=no', 'x509_extensions=usage',
      '[dn]', 'CN=OpenAtelier disposable update drill', '[usage]',
      'keyUsage=critical,digitalSignature', 'extendedKeyUsage=critical,codeSigning',
    ].join('\n') + '\n')
    run('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:3072', '-nodes', '-days', '1', '-sha256',
      '-config', 'openssl.cnf', '-keyout', 'key', '-out', 'cert'], keys)
    run('openssl', ['pkcs12', '-export', '-inkey', 'key', '-in', 'cert', '-out', 'drill.p12',
      '-passout', 'file:password', '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'], keys)
    const fingerprint = new X509Certificate(readFileSync(join(keys, 'cert'))).fingerprint.replaceAll(':', '')
    return { fingerprint, password, certificate: readFileSync(join(keys, 'drill.p12')).toString('base64') }
  } finally { rmSync(keys, { recursive: true, force: true }) }
}

function write(file, value) {
  writeFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 })
}

function configure(work, root, product, url) {
  const desktop = join(work, 'openatelier/apps/desktop')
  const oldName = JSON.parse(readFileSync(join(desktop, 'product.json'))).productName
  const app = join(work, product.productName + '.app')
  renameSync(join(work, oldName + '.app'), app)
  const contents = join(app, 'Contents')
  const resources = join(contents, 'Resources')
  const client = join(resources, 'app')
  renameSync(join(contents, 'MacOS', oldName), join(contents, 'MacOS', product.productName))
  for (const [key, value] of Object.entries({
    CFBundleName: product.productName, CFBundleDisplayName: product.productName,
    CFBundleExecutable: product.productName, CFBundleIdentifier: product.identifier,
  })) run('/usr/bin/plutil', ['-replace', key, '-string', value, 'Info.plist'], contents)
  // Use the very same transport and its compiled origin check as the application.
  const feed = packagedUpdateFeed(true, url)
  run(process.execPath, ['scripts/bundle.mjs', client, feed], desktop)
  rmSync(join(resources, 'app-update.yml'))
  writeMacOSAppUpdateConfig(resources, feed, product.identifier)
  copyFileSync(new URL('./fixture.cjs', import.meta.url), join(client, 'fixture.cjs'))
  write(join(client, 'drill.json'), { root })
  return app
}

function versionApp(app, product, version, build) {
  const contents = join(app, 'Contents')
  run('/usr/bin/plutil', ['-replace', 'CFBundleVersion', '-string', version + '.1', 'Info.plist'], contents)
  run('/usr/bin/plutil', ['-replace', 'CFBundleShortVersionString', '-string', version, 'Info.plist'], contents)
  write(join(contents, 'Resources/app/package.json'), { ...product, version, main: 'fixture.cjs' })
  write(join(contents, 'Resources/server/release.json'), { version, build })
}

/** The hash of the signed code directory. It covers the version, the executable and the seal over every resource. */
export function seal(app) {
  const { status, stderr } = spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', app], { encoding: 'utf8', timeout: 60_000 })
  assert.equal(status, 0)
  const [hash, ...others] = Array.from(stderr.matchAll(/^CDHash=([a-f0-9]{40})$/gm), match => match[1])
  assert.ok(hash && others.length === 0)
  return hash
}

export async function prepare({ work, root, product, url, installed, build }) {
  const app = configure(work, root, product, url)
  const spare = join(root, 'spare.app')
  run('/bin/cp', ['-cR', app, spare], root)
  const { fingerprint, password, certificate } = identity(root)
  const time = new Date().toISOString().replace(/\.\d+Z$/, '+00:00')
  function sign(version) {
    versionApp(app, product, version, build)
    process.env.OA_MAC_SIGNING_P12 = certificate
    process.env.OA_MAC_SIGNING_P12_PASSWORD = password
    try { signApp(work, product, time, fingerprint) } finally {
      delete process.env.OA_MAC_SIGNING_P12
      delete process.env.OA_MAC_SIGNING_P12_PASSWORD
    }
  }
  async function archive(version) {
    run('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--norsrc', app, join(root, archiveName(version))], root)
    writeFileSync(join(root, version + '.md'), '- ' + note + '\n')
    return describe(root, version, readNotes(version, pathToFileURL(root + '/')), true)
  }
  const seals = {}
  sign(from)
  seals[from] = seal(app)
  const initial = await archive(from)
  renameSync(app, installed)
  renameSync(spare, app)
  sign(to)
  seals[to] = seal(app)
  assert.notEqual(seals[from], seals[to])
  const assets = await archive(to)
  // LaunchServices must only be able to find the installed copy.
  rmSync(app, { recursive: true })
  return { initial, assets, fingerprint, seals }
}
