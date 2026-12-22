/** A connection's own command is asked for its commands as the Agent SDK asks, and nothing else is sent to it. */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { fieldsIn } from '../../agent-directory/src/parsing.ts'
import { listCommands } from '../src/command-list.ts'

/** A command that notes how it was started and what it was sent, and prints the lines given once it was asked.
 * @param lines What it answers with.
 * @param isGone Whether it then leaves by itself, as a launcher that cannot start Claude Code does.
 */
function commandThat(lines: readonly unknown[], isGone = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-list-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const path = join(root, 'launch')
  writeFileSync(join(root, 'answer'), lines.map(line => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join(''))
  writeFileSync(path, `#!/bin/sh
printf '%s\\n' "$PWD" "$ACCOUNT" "$*" > '${root}/started'
head -n 1 > '${root}/asked'
cat '${root}/answer'
${isGone ? 'exit 1' : ''}
cat >> '${root}/asked'
`)
  chmodSync(path, 0o755)
  const read = (name: string) => readFileSync(join(root, name), 'utf8').trim().split('\n')
  return { root, read, list: () => listCommands([path, '--org', '7'], { ACCOUNT: 'work' }, root) }
}

const answer = (commands: readonly unknown[]) => (
  { type: 'control_response', response: { subtype: 'success', request_id: 'commands', response: { commands } } }
)

test('the commands come from the answer to the first request, whatever a launcher or a hook prints before it', async () => {
  const { root, read, list } = commandThat([
    'Syncing', { type: 'system', subtype: 'hook_started' },
    answer([
      { name: 'compact', description: 'Compact', argumentHint: '<what>' }, { name: 'kit:write', description: 'Write' },
      { name: '__internal', description: '' }, { description: 'nameless' },
    ]),
  ])
  assert.deepEqual(await list(), [
    { name: 'compact', description: 'Compact', argumentHint: '<what>', kind: 'command' },
    { name: 'kit:write', description: 'Write', argumentHint: '', kind: 'skill' },
  ])
  const [directory, account, given = ''] = read('started')
  assert.deepEqual([directory, account], [root, 'work'])
  assert.ok(given.startsWith('--org 7 ') && given.includes('--permission-mode=default'))
  assert.deepEqual(read('asked').map(fieldsIn), [
    { type: 'control_request', request_id: 'commands', request: { subtype: 'initialize' } },
  ])
})

test('a command that does not start or answer is no empty list', async () => {
  await assert.rejects(commandThat(['not signed in'], true).list(), /did not list its commands/u)
  await assert.rejects(commandThat([{ type: 'control_response', response: { subtype: 'error', error: 'no' } }]).list(), /did not list/u)
  await assert.rejects(listCommands(['/none/launch'], {}, tmpdir()), /ENOENT/u)
})
