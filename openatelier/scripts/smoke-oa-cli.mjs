/** Run with the application's executable, before starting a daemon. No checkout modules are added to the child PATH. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = createRequire(new URL('../../packages/oa/oa-cli/package.json', import.meta.url))
const published = dirname(source.resolve('@getpaseo/cli/package.json'))
const manifest = directory => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))

function servers(modules) {
  if (!existsSync(modules)) return 0
  let count = 0
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const folder = join(modules, entry.name)
    const names = entry.name.startsWith('@') ? readdirSync(folder).map(name => join(folder, name)) : [folder]
    for (const name of names) {
      if (relative(modules, name) === join('@getpaseo', 'server')) count++
      count += servers(join(name, 'node_modules'))
    }
  }
  return count
}

/** @param deployment The installed dsh directory.
 * @returns The verified CLI entry inside the runtime, including an ASAR deployment.
 */
export function verifyOaCli(deployment) {
  // Resolution follows symlinks, including the macOS temporary directory.
  const modules = realpathSync(join(deployment, 'node_modules'))
  const oa = join(modules, '@openatelier/oa-cli')
  const entry = join(oa, 'lib/types/bin.js')
  const local = createRequire(join(oa, 'package.json'))
  const cli = dirname(realpathSync(local.resolve('@getpaseo/cli/package.json')))
  assert.ok(!relative(modules, cli).startsWith('..'), 'CLI resolved outside the runtime')
  const version = manifest(published).version
  assert.equal(manifest(oa).dependencies['@getpaseo/cli'], version)
  const installed = manifest(cli)
  assert.equal(installed.version, version)
  assert.deepEqual(installed.dependencies, manifest(published).dependencies)
  const resolveFromCli = createRequire(join(cli, 'package.json'))
  for (const name of Object.keys(installed.dependencies)) {
    // The protocol package exports subpaths only.
    const request = name === '@getpaseo/protocol' ? '@getpaseo/protocol/messages' : name
    const dependency = realpathSync(resolveFromCli.resolve(request))
    assert.ok(!relative(modules, dependency).startsWith('..'), name + ' resolved outside the runtime')
  }
  assert.equal(servers(modules), 1, 'the runtime must contain exactly one @getpaseo/server')
  assert.equal(manifest(join(modules, '@getpaseo/server')).version, version)
  const distribution = readdirSync(join(published, 'dist'), { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => relative(published, join(file.parentPath, file.name)))
  assert.ok(distribution.some(file => file.startsWith(join('dist', 'chunks') + '/')))
  for (const file of ['LICENSE', ...distribution]) {
    assert.ok(readFileSync(join(cli, file)).equals(readFileSync(join(published, file))), 'changed CLI file ' + file)
  }
  assert.ok(existsSync(entry), 'missing @openatelier/oa-cli/lib/types/bin.js')
  return entry
}

/** @param deployment The production runtime. Exercise the installed CLI with an empty data root and HOME. */
export function smokeOaCli(deployment) {
  const entry = verifyOaCli(deployment)
  const home = mkdtempSync(join(tmpdir(), 'oa-command-'))
  try {
    const options = {
      cwd: home, encoding: 'utf8', timeout: 30_000, windowsHide: true,
      env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8', OA_DATA_ROOT: home, ELECTRON_RUN_AS_NODE: '1' },
    }
    const help = spawnSync(process.execPath, [entry, '--help'], options)
    assert.equal(help.status, 0, 'oa --help failed')
    assert.match(help.stdout, /^Usage: oa /u)
    const list = spawnSync(process.execPath, [entry, 'ls'], options)
    assert.equal(list.status, 1, 'offline oa ls must fail')
    assert.equal(list.stderr.trim(), 'OpenAtelier 没开')
    assert.equal(list.stdout, '')
    assert.ok(!existsSync(join(home, '.paseo')), 'offline CLI touched the user daemon')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) smokeOaCli(process.argv[2])
