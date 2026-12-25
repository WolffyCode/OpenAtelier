/** Nobody signed in is only told of a connection's command that says so itself: anything else leaves it open. */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test, vi } from 'vitest'
import { checkCommand } from '../src/command-check.ts'

/** So long that a new file is looked at by macOS, and the one that hangs is over soon. */
const answerMs = 6000
vi.mock('@openatelier/agent-directory-paseo', async (original) => {
  const { askCommand, ...others } = await original<typeof import('@openatelier/agent-directory-paseo')>()
  const ask: typeof askCommand = (line, question, read) => askCommand(line, { ...question, answerMs }, read)
  return { ...others, askCommand: ask }
})

/** @param account What the command does when it is asked for its account. */
async function asked(account: string, environment: Readonly<Record<string, string>> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-check-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const command = join(root, 'launcher')
  writeFileSync(command, `#!/bin/sh\ncase "$1" in --version) echo '2.1.360 (Claude Code)';; auth) ${account};; esac\n`)
  chmodSync(command, 0o755)
  return (await checkCommand('work', [command], environment, root)).problem
}

test('a command of its own is signed out only when it says so', { timeout: 40_000 }, async () => {
  assert.equal(await asked('echo \'{"loggedIn": true}\''), undefined)
  assert.equal(await asked('echo \'{"loggedIn": false}\'; exit 1'), 'signed-out')
})

test('a command that fails when it is asked for its account is not signed out', { timeout: 40_000 }, async () => {
  for (const account of ['exit 1', 'echo Error: not logged in; exit 1', 'echo \'{"loggedIn": "no"}\'', 'echo \'{"loggedIn": false\'']) {
    assert.equal(await asked(account), 'command-failed', account)
  }
})

test('a command that does not answer in time is not signed out, whatever it printed so far', { timeout: 40_000 }, async () => {
  assert.equal(await asked('exec sleep 60'), 'command-failed')
  assert.equal(await asked('echo \'{"loggedIn": false}\'; exec sleep 60'), 'command-failed')
})

test('a command is asked with the variables it is started with', { timeout: 20_000 }, async () => {
  const account = '[ -n "$WORK_TOKEN" ] && echo \'{"loggedIn": true}\' || echo \'{"loggedIn": false}\''
  assert.equal(await asked(account, { WORK_TOKEN: 'fake' }), undefined)
})
