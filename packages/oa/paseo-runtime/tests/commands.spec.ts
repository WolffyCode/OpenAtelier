/** A command the user placed is found first, runs with its arguments and can be moved or let go while the daemon runs. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { commandDirectory, placeCommand } from '../src/commands.ts'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'

test('a placed command runs in the place of its name, until it is let go', { timeout: 40_000 }, (context) => {
  const { env } = isolation(context)
  const home = env.PASEO_HOME
  const program = (name: string) => {
    const path = join(env.HOME, name)
    writeFileSync(path, `#!/bin/sh\necho ${name.length} "$1" "$2"\n`)
    chmodSync(path, 0o755)
    return path
  }
  const run = () => execFileSync('claude', ['a b', "it's"], { env: { PATH: `${commandDirectory(home)}:/usr/bin:/bin` }, encoding: 'utf8' }).trim()
  placeCommand(home, 'claude', program("it's here"))
  assert.equal(run(), "9 a b it's")
  placeCommand(home, 'claude', program('moved'))
  assert.equal(run(), "5 a b it's")
  placeCommand(home, 'claude', undefined)
  assert.equal(existsSync(join(commandDirectory(home), 'claude')), false)
  assert.throws(() => { placeCommand(home, '../up', '/bin/sh') }, /plain name/)
  assert.throws(() => { placeCommand(home, 'claude', 'claude') }, /absolute path/)
})
