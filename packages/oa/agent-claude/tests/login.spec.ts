/** The account, read from the daemon's diagnostic in its released shape. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { type KeySources, loginOf, mayHaveKey } from '../src/login.ts'

/** @param auth What `claude auth status` printed, or undefined when the command is missing.
 * @returns The daemon's diagnostic: Claude's rows, then the two rows the daemon appends.
 */
function diagnosticOf(auth: string | undefined): string {
  // Command resolution rows may run over several unindented lines, as in the released daemon.
  const rows = [
    'Claude Code', '  Command source: default', '  which -a claude: Command failed: /usr/bin/which -a claude\nexit code: 1',
    '  Resolved path: /private/bin/claude', '  Version: 2.1.326 (Claude Code)',
  ]
  if (auth !== undefined) rows.push(`  Auth: ${auth}`)
  return [...rows, '  Models: 2', '  Status: Ready'].join('\n')
}
const signedOut = diagnosticOf('{"loggedIn":false}')

test.each([
  ['pretty JSON signed in', diagnosticOf('{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}'), 'authenticated'],
  ['compact JSON signed out', signedOut, 'signed-out'],
  // As the released command and daemon give it: signed out, the command exits 1 and the daemon adds the failure.
  ['signed out with the failed run after it', diagnosticOf('{\n  "loggedIn": false,\n  "authMethod": "none"\n}\nCommand failed: /private/bin/claude auth status'), 'signed-out'],
  ['a failed run with more after it', diagnosticOf('{"loggedIn": false}\nCommand failed: /private/bin/claude auth status\nmore'), 'unknown'],
  ['text output', diagnosticOf('Logged in as someone'), 'unknown'],
  ['JSON mixed with a warning', diagnosticOf('{"loggedIn": true}\nwarning: update available'), 'unknown'],
  ['a second Auth row in the output', diagnosticOf('note\n  Auth: {"loggedIn": true}'), 'unknown'],
  ['a second Auth row after the appended rows', `${signedOut}\n  Auth: {"loggedIn": true}`, 'unknown'],
  ['a non-boolean answer', diagnosticOf('{"loggedIn": "yes"}'), 'unknown'],
  ['an array', diagnosticOf('[true]'), 'unknown'],
  ['no Auth row', diagnosticOf(undefined), 'unknown'],
  ['no rows appended by the daemon', 'Claude Code\n  Auth: {"loggedIn": true}', 'unknown'],
  ['another provider', diagnosticOf('{"loggedIn": true}').replace('Claude Code', 'Codex'), 'unknown'],
])('%s', (_label, diagnostic, login) => {
  assert.equal(loginOf(diagnostic), login)
})

test('a missing sign-in is only certain while no place the check leaves out may have a key', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oa-login-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const project = join(root, 'project')
  mkdirSync(join(project, '.claude'), { recursive: true })
  const files = { settings: join(root, 'settings.json') }
  const asked = (more: Partial<KeySources> = {}) => mayHaveKey({ variables: [], settings: undefined, files, directory: project, ...more })
  const inProject = async (text: string) => {
    writeFileSync(join(project, '.claude', 'settings.local.json'), text)
    return [await asked(), await asked({ directory: undefined })]
  }
  assert.equal(await asked(), false)
  assert.deepEqual(await inProject('{"env": {"ANTHROPIC_MODEL": "big"}, "model": "big"}'), [false, false])
  assert.deepEqual(await inProject('{"env": {"ANTHROPIC_AUTH_TOKEN": "fake"}}'), [true, false])
  assert.deepEqual(await inProject('{"apiKeyHelper": "/bin/echo fake"}'), [true, false])
  // Not to be read here says nothing of what Claude Code makes of it.
  assert.deepEqual(await inProject('{"env": '), [true, false])
  rmSync(join(project, '.claude'), { recursive: true })
  assert.equal(await asked({ variables: ['HTTPS_PROXY', 'CLAUDE_CODE_USE_BEDROCK'] }), true)
  assert.equal(await asked({ settings: '{"apiKeyHelper": "/bin/echo fake"}' }), true)
  writeFileSync(files.settings, '{"env": {"ANTHROPIC_API_KEY": "fake"}}')
  assert.equal(await asked({ directory: undefined }), true)
})
