/** The macOS user link resolves back to one application and forwards every argument to its own executable. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

function fixture() {
  const temporary = realpathSync(tmpdir())
  const home = realpathSync(mkdtempSync(join(temporary, 'oa terminal-')))
  assert(home.startsWith(temporary + sep) && dirname(home) === temporary, 'Only temporary homes may be used')
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  const contents = join(home, 'Renamed Copy.app/Contents')
  const launcher = join(contents, 'Resources/bin/oa')
  const entry = join(contents, 'Resources/app.asar/dsh/node_modules/@openatelier/oa-cli/lib/types/bin.js')
  const executable = join(contents, 'MacOS/OpenAtelier Fixture')
  const link = join(home, '.local/bin/oa')
  for (const file of [launcher, entry, executable, link]) mkdirSync(dirname(file), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'),
    '<plist version="1.0"><dict><key>CFBundleExecutable</key><string>OpenAtelier Fixture</string></dict></plist>')
  copyFileSync(new URL('../oa-bin/oa', import.meta.url), launcher)
  symlinkSync(process.execPath, executable)
  symlinkSync(launcher, join(home, 'middle'))
  symlinkSync(relative(dirname(link), join(home, 'middle')), link)
  writeFileSync(join(dirname(entry), 'package.json'), '{"type":"module"}')
  writeFileSync(entry, `
    console.log(JSON.stringify({ args: process.argv.slice(2), node: process.env.ELECTRON_RUN_AS_NODE, cwd: process.cwd() }))
    process.exitCode = 7
  `)
  const run = (args: string[]) => spawnSync(link, args, {
    cwd: home, env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8' }, encoding: 'utf8',
  })
  return { run, home, entry, executable }
}

it.skipIf(process.platform !== 'darwin')('follows mixed relative and absolute links without splitting names or changing the caller directory', () => {
  const { run, home } = fixture()
  const args = ['--help', 'two words', '', '引号"和$PATH', '*']
  const result = run(args)
  expect(result.stderr).toBe('')
  expect(result.status).toBe(7)
  expect(JSON.parse(result.stdout)).toEqual({ args, node: '1', cwd: home })
})

it.skipIf(process.platform !== 'darwin').each(['entry', 'executable'] as const)('reports a missing %s without starting the GUI', (file) => {
  const context = fixture()
  rmSync(context[file])
  const result = context.run(['--help'])
  expect(result.status).toBe(1)
  expect(result.stderr).toBe('找不到 OpenAtelier，在设置里重新装一次 oa\n')
})
