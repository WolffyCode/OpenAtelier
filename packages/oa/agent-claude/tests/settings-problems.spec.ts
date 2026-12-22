/** Settings files Claude Code would skip without a word. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { settingsProblems } from '../src/settings-problems.ts'

function setup(context: TestContext) {
  const { root } = isolation(context)
  const write = (path: string, text: string) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    return file
  }
  const files = {
    state: join(root, 'state.json'), settings: join(root, 'user/settings.json'), plugins: join(root, 'plugins'), sessions: '/none',
    projects: '/none', agents: '/none/agents',
  }
  return { write, files, directory: join(root, 'repo') }
}

test('a file that is no JSON, or holds a part of the wrong shape, is named with what is wrong', async (context) => {
  const { write, files, directory } = setup(context)
  assert.deepEqual(await settingsProblems(directory, [files]), [])
  const user = write('user/settings.json', '{ "env": [] }')
  const project = write('repo/.claude/settings.json', '{ "permissions": { "allow": "Bash" } }')
  const local = write('repo/.claude/settings.local.json', '{ "hooks": ')
  write('repo/.mcp.json', '{ "mcpServers": {} }')
  const problems = await settingsProblems(directory, [files])
  assert.deepEqual(problems.map(({ path }) => path), [user, project, local])
  assert.deepEqual(problems.slice(0, 2).map(({ message }) => message), ['env has the wrong shape', 'permissions.allow has the wrong shape'])
  assert.deepEqual((await settingsProblems(undefined, [files])).map(({ path }) => path), [user])
})
