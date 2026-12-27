import assert from 'node:assert/strict'
import { test } from 'vitest'
import { classify, owners } from '@openatelier/backend-contract'
import { fixture } from './fixture.ts'

function verify(help: string, registered: Iterable<string>) {
  const commands = help.split(/^Commands:\s*$/mu)[1]
  assert.ok(commands)
  const visible = Array.from(commands.matchAll(/^  (\S+)/gmu), row => row[1]!)
  assert.ok(visible.includes('help') && visible.includes('ls'))
  // The official manifest hides this legacy alias from --help.
  assert.deepEqual([...registered].sort(), [...visible, 'worktree'].sort())
}

test('the published CLI and the ownership table agree in both directions', async (context) => {
  const result = await fixture(context).original(['--help'])
  assert.equal(result.code, 0)
  verify(result.stdout, owners.keys())
  const missing = new Map(owners)
  missing.delete('send')
  assert.throws(() => { verify(result.stdout, missing.keys()) }, assert.AssertionError)
  assert.throws(() => { verify(result.stdout, [...owners.keys(), 'stale']) }, assert.AssertionError)
})

test('global flags and agent subcommands cannot disguise a different owner', () => {
  for (const args of [['--json', 'agent', '--format=json', 'open', 'abc'], ['agent', '--', 'open', 'abc'],
    ['daemon'], ['daemon', 'config'], ['--format', 'json', 'restart']]) {
    assert.equal(classify(args).kind, 'backend')
  }
  for (const args of [['agent', 'stop'], ['stop'], ['worktree'], ['--json', 'agent', 'send', 'abc', 'help']]) {
    assert.equal(classify(args).kind, 'forward')
  }
  for (const args of [['new-command'], ['constructor'], ['--relay'], ['plugin', 'install'], ['hub'], ['usage']]) {
    assert.equal(classify(args).kind, 'unsupported')
  }
  for (const sub of ['start', 'stop', 'set-password', 'pair']) {
    assert.equal(classify(['daemon', sub]).kind, 'managed')
  }
  assert.equal(classify(['agent', 'send', '--prompt', '--help', 'abc']).target, 'abc')
  assert.equal(classify(['send', 'abc', '--', '--help']).kind, 'forward')
})
