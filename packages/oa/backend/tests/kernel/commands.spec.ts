/** Both shell names execute the private CLI, including when the daemon specifies it by path. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { daemonLaunchEnvironment } from '@getpaseo/server/daemon-control'
import { test } from 'vitest'
import { commandDirectory, placeCommand } from '../../src/kernel/commands.ts'
import { supervisorLaunch } from '../../src/kernel/environment.ts'
import { ChannelFiles } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'

test('the private command passes fixed and caller arguments literally and exports only its own settings', (context) => {
  const installation = desktop(context)
  const { home } = new ChannelFiles(installation)
  const bin = commandDirectory(home)
  const command = join(home, "app's node")
  symlinkSync(process.execPath, command)
  const script = join(home, "app's bin.cjs")
  writeFileSync(script, 'console.log(JSON.stringify([process.env.OA_DATA_ROOT, process.env.ELECTRON_RUN_AS_NODE, ...process.argv.slice(2)]))')
  const data = "a 'quoted' folder\n$HOME"
  const launch = { command, args: [script, 'fixed value', ''], env: { OA_DATA_ROOT: data, ELECTRON_RUN_AS_NODE: '1' } }
  placeCommand(home, 'oa', launch)
  placeCommand(home, 'paseo', launch)
  assert.equal(readFileSync(join(bin, 'oa'), 'utf8'), readFileSync(join(bin, 'paseo'), 'utf8'))
  assert.equal(statSync(join(bin, 'oa')).mode & 0o777, 0o700)
  const env = daemonLaunchEnvironment(supervisorLaunch(installation.environment, home, 'node'))
  assert.equal(env.PASEO_CLI, join(bin, 'paseo'))
  assert.equal(env.OA_DATA_ROOT, undefined)
  const args = ['ls', "it's here", '$(exit 3)', '*']
  for (const name of ['oa', 'paseo', env.PASEO_CLI]) {
    const result = execFileSync(name, args, { env, encoding: 'utf8' })
    assert.deepEqual(JSON.parse(result), [data, '1', 'fixed value', '', ...args])
  }
})

test('a wrapper cannot escape the private directory or interpret an environment name as shell input', (context) => {
  const { home } = new ChannelFiles(desktop(context))
  const spec = { command: process.execPath, args: [], env: {} }
  assert.throws(() => { placeCommand(home, '../oa', spec) }, TypeError)
  assert.throws(() => { placeCommand(home, 'oa', { ...spec, command: 'node' }) }, TypeError)
  assert.throws(() => { placeCommand(home, 'oa', { ...spec, env: { 'A;exit': '1' } }) }, TypeError)
  symlinkSync(home, commandDirectory(home))
  assert.throws(() => { placeCommand(home, 'oa', spec) })
})
