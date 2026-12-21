/** What Claude Code would run in a directory, read from its real file layout. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { inspectDirectory } from '../src/directory-report.ts'

function setup(context: TestContext) {
  const root = realpathSync(isolation(context).root)
  const write = (path: string, content: unknown) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
    return file
  }
  const state = write('state/.claude.json', { projects: { '/yes': { hasTrustDialogAccepted: true }, '/no': { hasTrustDialogAccepted: false }, '/odd': 1 } })
  return { repo: join(root, 'repo/app'), write, state }
}

test('hooks and MCP servers are listed with what they run, those of the directories above included', async (context) => {
  const { repo, write, state } = setup(context)
  const before = readFileSync(state, 'utf8')
  write('repo/app/.claude/settings.json', {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: './setup.sh' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'http', url: 'http://127.0.0.1:1/' }, { type: 'prompt' }] }],
    },
  })
  write('repo/app/.claude/settings.local.json', { hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'say done' }] }] }, model: 'x' })
  write('repo/app/.mcp.json', { mcpServers: { docs: { command: 'npx', args: ['-y', 'docs'] } } })
  write('repo/.mcp.json', { mcpServers: { web: { type: 'http', url: 'https://mcp.example.invalid' } } })
  assert.deepEqual(await inspectDirectory(repo, state), {
    trusted: ['/yes'], unreadable: [],
    runs: [
      { kind: 'hook', name: 'SessionStart', command: './setup.sh' },
      { kind: 'hook', name: 'PreToolUse (Bash)', command: 'http://127.0.0.1:1/' },
      { kind: 'hook', name: 'PreToolUse (Bash)', command: 'prompt' },
      { kind: 'hook', name: 'Stop', command: 'say done' },
      { kind: 'mcp-server', name: 'docs', command: 'npx -y docs' },
      { kind: 'mcp-server', name: 'web', command: 'https://mcp.example.invalid' },
    ],
  })
  assert.equal(readFileSync(state, 'utf8'), before)
})

test('a file that cannot be read is named, one of another shape runs nothing, and an unreadable state trusts nothing', async (context) => {
  const { repo, write } = setup(context)
  const broken = write('repo/app/.claude/settings.json', '{ "hooks": ')
  write('repo/app/.claude/settings.local.json', { hooks: { Stop: 'x', Start: [1, { hooks: 2 }] } })
  write('repo/app/.mcp.json', [])
  const state = write('state/broken.json', 'no json')
  assert.deepEqual(await inspectDirectory(repo, state), { trusted: [], runs: [], unreadable: [broken] })
  assert.deepEqual(await inspectDirectory(join(repo, 'missing'), join(repo, 'none.json')), { trusted: [], runs: [], unreadable: [] })
})
