/** Exercise the actual entry inside a temporary archive layout, stopping at the CLI call. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { desktopIdentity, desktopPaths } from '@openatelier/identity'
import { onTestFinished, test } from 'vitest'

function channelFixture() {
  const temp = realpathSync(tmpdir())
  const home = realpathSync(mkdtempSync(join(temp, 'oa channel-')))
  assert(home.startsWith(temp + sep) && dirname(home) === temp)
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  const archive = join(home, 'Renamed.app/Contents/Resources/app.asar')
  const directory = join(archive, 'cli/lib/types')
  const entry = join(directory, 'bin.ts')
  mkdirSync(directory, { recursive: true })
  mkdirSync(join(archive, 'node_modules/@openatelier'), { recursive: true })
  symlinkSync(dirname(fileURLToPath(import.meta.resolve('@openatelier/identity'))), join(archive, 'node_modules/@openatelier/identity'))
  copyFileSync(new URL('../src/bin.ts', import.meta.url), entry)
  copyFileSync(new URL('../src/locales.ts', import.meta.url), join(directory, 'locales.ts'))
  writeFileSync(join(directory, 'package.json'), '{"type":"module"}')
  writeFileSync(join(home, 'package.json'), '{"oaChannel":"release"}')
  writeFileSync(join(directory, 'index.ts'), `
    export function runOa(args, root) {
      const { OA_DATA_ROOT, ELECTRON_RUN_AS_NODE } = process.env
      console.log(JSON.stringify({ args, root, OA_DATA_ROOT, ELECTRON_RUN_AS_NODE }))
      return 0
    }
  `)
  function run(manifest: string | undefined, override?: string) {
    if (manifest !== undefined) writeFileSync(join(archive, 'package.json'), manifest)
    return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx/esm'), entry, 'ls', '--json'], {
      cwd: home, env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8', ELECTRON_RUN_AS_NODE: '1',
        ...(override !== undefined && { OA_DATA_ROOT: override }) },
      encoding: 'utf8', timeout: 5000,
    })
  }
  return { run, home }
}

test('uses the package channel independently of the bundle name and working directory; an explicit root takes precedence', () => {
  const { run, home } = channelFixture()
  for (const oaChannel of ['release', 'beta', 'alpha']) {
    const result = run(JSON.stringify({ oaChannel }))
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), { args: ['ls', '--json'], root: desktopPaths(desktopIdentity(oaChannel), home).root })
  }
  const root = join(home, 'override')
  assert.deepEqual(JSON.parse(run('{}', root).stdout), { args: ['ls', '--json'], root })
})

test('never runs the CLI without a valid private directory, even with a channel in the working directory', () => {
  const { run } = channelFixture()
  for (const manifest of [undefined, 'bad', '{}', '{"oaChannel":"dev"}', '{"oaChannel":"unknown"}', '{"oaChannel":null}']) {
    const result = run(manifest)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.deepEqual(JSON.parse(result.stderr), { error: { code: 'OA_OFFLINE', message: '找不到 OpenAtelier，在设置里重新装一次 oa' } })
  }
  for (const root of ['', 'relative']) assert.equal(run('{"oaChannel":"release"}', root).status, 1)
}, 15000)
