/** Claude Code's own files and a project's: where they are, the agents they define and the Sessions they say are open. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { standing } from '../../agent-directory-paseo/tests/configured.ts'
import { claudeCode } from '../src/agent.ts'
import { openSessions } from '../src/open-sessions.ts'
import { personasIn } from '../src/personas.ts'
import { claudeFiles } from '../src/settings-files.ts'

test('a Session can start as an agent of the user or the project, the nearest one of a name', async (context) => {
  const root = realpathSync(isolation(context).root)
  const repo = join(root, 'repo/app')
  const own = join(root, 'state/agents')
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const agent = (path: string, name: string, more = '') => { write(path, `---\nname: ${name}\ndescription: From ${path}\n${more}---\nHello`) }
  agent('state/agents/deep/mine.md', 'mine', 'permissionMode: some-new-mode\n')
  agent('state/agents/both.md', 'both')
  agent('.claude/agents/above.md', 'above')
  mkdirSync(join(root, 'repo/.git'), { recursive: true })
  agent('repo/.claude/agents/both.md', 'both', 'permissionMode: bypassPermissions\n')
  agent('repo/app/.claude/agents/near.md', 'near', 'permissionMode: plan\n')
  write('repo/app/.claude/agents/unnamed.md', '---\ndescription: x\n---\n')
  write('repo/app/.claude/agents/plain.md', 'Hello')
  const listed = async (directory?: string) => (
    (await personasIn(directory, own)).map(({ id, description, ...mode }) => [id, description, mode.fileModeId, mode.mayActUnasked])
  )
  // Claude Code 2.1.353 looks no further than the repository's root.
  assert.deepEqual(await listed(repo), [
    ['both', 'From repo/.claude/agents/both.md', 'bypassPermissions', true], ['mine', 'From state/agents/deep/mine.md', 'some-new-mode', true],
    ['near', 'From repo/app/.claude/agents/near.md', 'plan', undefined],
  ])
  assert.deepEqual(await listed(), [
    ['both', 'From state/agents/both.md', undefined, undefined], ['mine', 'From state/agents/deep/mine.md', 'some-new-mode', true],
  ])
  const claude = claudeCode({ ...claudeFiles(join(root, 'state')), agents: own }, standing())
  const start = {
    cwd: repo, supplierId: brandString<SupplierId>('official'), plugins: [], directories: [], personaId: 'both', fallbackModelIds: ['a', 'b'],
  }
  assert.deepEqual(claude.launchArguments?.(start), ['--agent=both', '--fallback-model=a,b'])
  assert.deepEqual((await claude.personasIn?.(undefined))?.length, 2)
})

test('Claude Code keeps its files in its directory, or in one set for it', () => {
  assert.deepEqual(claudeFiles('/set'), {
    settings: '/set/settings.json', sessions: '/set/sessions', projects: '/set/projects', agents: '/set/agents',
  })
  assert.equal(claudeFiles(undefined).settings, join(homedir(), '.claude/settings.json'))
})

test('a Session counts as open while the process that has it runs', async (context) => {
  const root = realpathSync(isolation(context).root)
  const gone = spawnSync(process.execPath, ['--version']).pid
  const files = {
    mine: { pid: process.pid, sessionId: 'open' }, old: { pid: gone, sessionId: 'closed' }, odd: { pid: '1', sessionId: 'odd' }, bare: { pid: process.pid },
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, `${name}.json`), JSON.stringify(content))
  writeFileSync(join(root, 'torn.json'), '{')
  assert.deepEqual([...await openSessions(root)], ['open'])
  assert.deepEqual([...await openSessions(join(root, 'none'))], [])
})
