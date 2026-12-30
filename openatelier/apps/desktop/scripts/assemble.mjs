/** Runs inside the chosen Git archive without signing credentials. */
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { checkMinimumSystem } from './minimum-system.mjs'
import { packagedUpdateFeed, writeMacOSAppUpdateConfig } from './packaged-update-feed.mjs'

const [version, commit, electron, kind, testUrl, checks] = process.argv.slice(2)
const root = process.cwd()
const desktop = dirname(import.meta.dirname)
const { name, productName, identifier, channel } = JSON.parse(readFileSync(join(desktop, 'product.json'), 'utf8'))
const workspace = join(root, 'packages/oa')
const app = join(root, productName + '.app')
const contents = join(app, 'Contents')
const resources = join(contents, 'Resources')
const server = join(resources, 'server')
const client = join(resources, 'app')

function run(program, args, cwd = root) {
  execFileSync(program, args, { cwd, stdio: 'inherit' })
}

function install(folder, production) {
  const args = ['install', '--frozen-lockfile', '--ignore-scripts', '--package-import-method=copy']
  if (production) args.push('--prod')
  if (process.env.OA_OFFLINE === '1') args.push('--offline')
  if (process.env.OA_PNPM_STORE) args.push('--store-dir', process.env.OA_PNPM_STORE)
  if (process.env.OA_PNPM_CACHE) args.push('--cache-dir', process.env.OA_PNPM_CACHE)
  run('pnpm', args, folder)
}

function put(path, value) {
  writeFileSync(path, JSON.stringify(value) + '\n')
}

if (channel !== 'beta') throw new Error('Expected a v3 Beta product')
const updateUrl = packagedUpdateFeed(kind === 'test', testUrl)
install(desktop, false)
install(workspace, false)
run('pnpm', ['-r', '--workspace-concurrency=1', 'run', 'build'], workspace)
if (checks === '--check') {
  for (const [script, ...args] of [['check'], ['check', '--web-output'], ['smoke'], ['plugins']]) {
    run(process.execPath, ['openatelier/scripts/v3/' + script + '.mjs', ...args])
  }
  run('pnpm', ['-r', '--workspace-concurrency=1', 'run', 'typecheck'], workspace)
  run('pnpm', ['run', 'typecheck'], desktop)
  run('pnpm', ['run', 'test'], desktop)
  const tests = readdirSync(join(desktop, 'tests')).filter(name => name.endsWith('.test.mjs'))
  run(process.execPath, ['--test', '--test-timeout=60000', '--test-concurrency=1', ...tests.map(name => 'tests/' + name)], desktop)
}
const unpacked = join(root, 'electron')
run('/usr/bin/ditto', ['-xk', electron, unpacked])
renameSync(join(unpacked, 'Electron.app'), app)
for (const file of ['LICENSE', 'LICENSES.chromium.html']) copyFileSync(join(unpacked, file), join(resources, file))
rmSync(join(resources, 'default_app.asar'))
mkdirSync(client)
run(process.execPath, ['scripts/bundle.mjs', client, updateUrl ?? ''], desktop)
if (updateUrl) writeMacOSAppUpdateConfig(resources, updateUrl, identifier)
for (const file of ['main.cjs', 'server-entry.mjs', 'proxy.mjs', 'startup-dialog.cjs']) {
  const entry = join(desktop, 'src', file)
  run(process.execPath, ['--check', entry])
  copyFileSync(entry, join(client, file))
}
put(join(client, 'package.json'), { name, productName, version, main: 'main.cjs' })
copyFileSync(join(desktop, 'icon.icns'), join(resources, 'electron.icns'))
renameSync(join(contents, 'MacOS/Electron'), join(contents, 'MacOS', productName))
function plist(file, key, value) {
  run('/usr/bin/plutil', ['-replace', key, '-string', value, file])
}
for (const [key, value] of Object.entries({
  LSMinimumSystemVersion: '14.0',
  CFBundleExecutable: productName, CFBundleName: productName, CFBundleDisplayName: productName,
  CFBundleIdentifier: identifier, CFBundleShortVersionString: version, CFBundleVersion: version + '.1',
})) plist(join(contents, 'Info.plist'), key, value)
for (const helper of readdirSync(join(contents, 'Frameworks'))) {
  if (helper.endsWith('.app')) plist(join(contents, 'Frameworks', helper, 'Contents/Info.plist'), 'CFBundleExecutable', helper.slice(0, -4))
}

const output = join(server, 'packages/oa')
mkdirSync(output, { recursive: true })
for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) copyFileSync(join(workspace, file), join(output, file))
const packages = readFileSync(join(workspace, 'pnpm-workspace.yaml'), 'utf8').split('\n').filter(line => line.startsWith('  - '))
for (const row of packages) {
  const relative = row.slice(4)
  const source = resolve(workspace, relative)
  const target = resolve(output, relative)
  if (!target.startsWith(server + '/')) throw new Error('Unexpected workspace path')
  mkdirSync(target, { recursive: true })
  for (const file of ['lib', 'package.json']) {
    cpSync(join(source, file), join(target, file), { recursive: true, verbatimSymlinks: true })
  }
  for (const folder of ['', 'src/client/views']) {
    const directory = join(source, folder)
    if (!existsSync(directory)) continue
    for (const file of readdirSync(directory).filter(name => /^(NOTICE|LICENSE)(-|\.|$)/.test(name))) {
      mkdirSync(join(target, folder), { recursive: true })
      copyFileSync(join(directory, file), join(target, folder, file))
    }
  }
}
const configuration = join(output, 'backend-core/configuration/package.json')
put(configuration, { ...JSON.parse(readFileSync(configuration, 'utf8')), oaChannel: channel })
install(output, true)
for (const file of readdirSync(server, { recursive: true, encoding: 'utf8' })) {
  if (file.endsWith('/node_modules/.bin') || /\/node_modules\/\.(modules\.yaml|pnpm-workspace-state-v1\.json|pnpm-task-run-state-v1)$/.test(file)) {
    rmSync(join(server, file), { recursive: true, force: true })
  }
}
copyFileSync(join(root, 'LICENSE'), join(server, 'LICENSE'))
copyFileSync(process.execPath, join(server, 'node'))
copyFileSync(resolve(process.execPath, '../../LICENSE'), join(server, 'LICENSE.node'))
put(join(server, 'release.json'), { version, build: commit.slice(0, 10) })
checkMinimumSystem(app)
if (checks === '--check') {
  const home = realpathSync(root) + '/channel-check'
  mkdirSync(home, { mode: 0o700 })
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { channel, openDataRoot } from './backend-core/configuration/lib/root.js'
    assert.equal(channel, 'beta')
    const data = openDataRoot()
    assert.equal(data, join(process.env.HOME, '.oa/v3-beta'))
    const marker = readFileSync(join(data, 'oa-root.json'), 'utf8')
    assert.equal(JSON.parse(marker).channel, channel)
    const alpha = join(process.env.HOME, '.oa/alpha')
    mkdirSync(alpha, { mode: 0o700 })
    const original = JSON.stringify({ ...JSON.parse(marker), channel: 'alpha' })
    writeFileSync(join(alpha, 'oa-root.json'), original)
    process.env.OA_DATA_ROOT = alpha
    assert.throws(() => openDataRoot(), /渠道不匹配/)
    assert.equal(readFileSync(join(alpha, 'oa-root.json'), 'utf8'), original)
  `], { cwd: output, env: { HOME: home }, stdio: 'inherit' })
}
