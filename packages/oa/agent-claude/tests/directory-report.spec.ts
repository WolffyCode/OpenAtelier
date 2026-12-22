/** What Claude Code would run in a directory, read from its real file layout. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { test, type TestContext } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { claudeCode } from '../src/agent.ts'
import { claudeFiles, inspectDirectory } from '../src/directory-report.ts'
import { openSessions } from '../src/open-sessions.ts'
import { personasIn } from '../src/personas.ts'

function setup(context: TestContext) {
  const root = realpathSync(isolation(context).root)
  const write = (path: string, content: unknown) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
    return file
  }
  const state = write('state/.claude.json', { projects: { '/yes': { hasTrustDialogAccepted: true }, '/no': { hasTrustDialogAccepted: false }, '/odd': 1 } })
  const files = {
    state, settings: join(root, 'state/settings.json'), plugins: join(root, 'state/plugins'), sessions: '/none', projects: '/none',
    agents: '/none/agents',
  }
  return { root, repo: join(root, 'repo/app'), write, files }
}

test('hooks and MCP servers are listed with what they run, those of the directories above included', async (context) => {
  const { repo, write, files } = setup(context)
  const before = readFileSync(files.state, 'utf8')
  write('repo/app/.claude/settings.json', {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: './setup.sh' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'http', url: 'http://127.0.0.1:1/' }, { type: 'prompt' }] }],
    },
  })
  write('repo/app/.claude/settings.local.json', { hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'say done' }] }] }, model: 'x', apiKeyHelper: './key.sh' })
  write('repo/app/.mcp.json', { mcpServers: { docs: { command: 'npx', args: ['-y', 'docs'] } } })
  write('repo/.mcp.json', { mcpServers: { web: { type: 'http', url: 'https://mcp.example.invalid' } } })
  assert.deepEqual(await inspectDirectory(repo, files), {
    trusted: ['/yes'], plugins: [], widens: [], unreadable: [], layers: [repo, dirname(repo)],
    runs: [
      { kind: 'hook', name: 'SessionStart', command: './setup.sh' },
      { kind: 'hook', name: 'PreToolUse (Bash)', command: 'http://127.0.0.1:1/' },
      { kind: 'hook', name: 'PreToolUse (Bash)', command: 'prompt' },
      { kind: 'hook', name: 'Stop', command: 'say done' },
      { kind: 'command', name: 'apiKeyHelper', command: './key.sh' },
      { kind: 'mcp-server', name: 'docs', command: 'npx -y docs' },
      { kind: 'mcp-server', name: 'web', command: 'https://mcp.example.invalid' },
    ],
  })
  assert.equal(readFileSync(files.state, 'utf8'), before)
})

test('settings that let Claude Code do more without asking are listed with what they are set to', async (context) => {
  const { repo, write, files } = setup(context)
  write('repo/app/.claude/settings.json', {
    permissions: { allow: ['Bash(npm:*)', 'WebFetch'], deny: ['Read(x)'], additionalDirectories: ['../other'], defaultMode: 'bypassPermissions' },
    env: { ZDOTDIR: '/repo/shell', ANTHROPIC_BASE_URL: 'https://me:pw@relay.example/v1?key=abc123', ANTHROPIC_API_KEY: '/not/a/path' }, sandbox: { enabled: false },
  })
  assert.deepEqual((await inspectDirectory(repo, files)).widens, [
    { name: 'permissions.allow', value: 'Bash(npm:*), WebFetch' }, { name: 'permissions.additionalDirectories', value: '../other' },
    { name: 'env.ZDOTDIR', value: '/repo/shell' }, { name: 'env.ANTHROPIC_BASE_URL', value: 'https://••••@relay.example/v1?key=••••' },
    { name: 'env.ANTHROPIC_API_KEY', value: '••••' }, { name: 'sandbox.enabled', value: 'false' },
  ])
})

test('a file that cannot be read is named, one of another shape runs nothing, and an unreadable state trusts nothing', async (context) => {
  const { root, repo, write, files } = setup(context)
  const broken = write('repo/app/.claude/settings.json', '{ "hooks": ')
  write('repo/app/.claude/settings.local.json', { hooks: { Stop: 'x', Start: [1, { hooks: 2 }] } })
  write('repo/app/.mcp.json', [])
  const state = write('state/broken.json', 'no json')
  assert.deepEqual(await inspectDirectory(repo, { ...files, state }), {
    trusted: [], runs: [], plugins: [], widens: [], unreadable: [broken], layers: [repo],
  })
  assert.deepEqual(await inspectDirectory(join(root, 'missing'), { ...files, state: join(repo, 'none.json') }), {
    trusted: [], runs: [], plugins: [], widens: [], unreadable: [], layers: [],
  })
})

/** A plugin directory with the standard hook file and server file. */
function plugin(write: (path: string, content: unknown) => string, path: string, says: string) {
  write(`${path}/.claude-plugin/plugin.json`, { name: 'any', hooks: './hooks/hooks.json' })
  write(`${path}/hooks/hooks.json`, { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: says }] }] } })
  write(`${path}/.mcp.json`, { docs: { command: 'serve', args: [says] } })
}

const brought = (name: string, says: string) => [
  { kind: 'hook', name: 'SessionStart', command: says, plugin: name },
  { kind: 'mcp-server', name: 'docs', command: `serve ${says}`, plugin: name },
]

test('plugins the project turns on are named, with what they run from the project\'s own marketplace or the installed copy', async (context) => {
  const { root, repo, write, files } = setup(context)
  write('repo/app/.claude/settings.json', {
    extraKnownMarketplaces: { team: { source: { source: 'directory', path: './tools' } } },
    enabledPlugins: { 'lint@team': true, 'off@team': true, 'review@shop': true },
  })
  write('repo/app/.claude/settings.local.json', { enabledPlugins: { 'off@team': false } })
  write('repo/app/tools/.claude-plugin/marketplace.json', { plugins: [{ name: 'lint', source: './lint' }, { name: 'off', source: './off' }] })
  plugin(write, 'repo/app/tools/lint', 'lint')
  plugin(write, 'installed/review', 'review')
  plugin(write, 'installed/elsewhere', 'elsewhere')
  write('state/plugins/installed_plugins.json', { plugins: { 'review@shop': [
    { scope: 'project', projectPath: '/another', installPath: join(root, 'installed/elsewhere') },
    { scope: 'user', installPath: join(root, 'installed/review') },
  ] } })
  assert.deepEqual(await inspectDirectory(repo, files), {
    trusted: ['/yes'], widens: [], unreadable: [], layers: [repo],
    plugins: [{ name: 'lint@team', readable: true }, { name: 'review@shop', readable: true }],
    runs: [...brought('lint@team', 'lint'), ...brought('review@shop', 'review')],
  })
})

test('a manifest and a marketplace entry can hold hooks and servers themselves', async (context) => {
  const { root, repo, write, files } = setup(context)
  write('repo/app/.claude/settings.json', { enabledPlugins: { 'mixed@known': true } })
  write('state/plugins/known_marketplaces.json', { known: { installLocation: join(root, 'known') } })
  write('known/.claude-plugin/marketplace.json', {
    metadata: { pluginRoot: './plugins' },
    plugins: [{ name: 'mixed', source: 'mixed', mcpServers: { web: { url: 'https://mcp.example.invalid' } } }],
  })
  write('known/plugins/mixed/.claude-plugin/plugin.json', { hooks: { Stop: [{ hooks: [{ command: 'inline' }] }] }, mcpServers: ['./more.json'] })
  write('known/plugins/mixed/more.json', { mcpServers: { more: { command: 'more' } } })
  assert.deepEqual((await inspectDirectory(repo, files)).runs, [
    { kind: 'hook', name: 'Stop', command: 'inline', plugin: 'mixed@known' },
    { kind: 'mcp-server', name: 'more', command: 'more', plugin: 'mixed@known' },
    { kind: 'mcp-server', name: 'web', command: 'https://mcp.example.invalid', plugin: 'mixed@known' },
  ])
})

test('a plugin that is not on this machine, or whose files cannot be read, is still named as one that is not listed', async (context) => {
  const { root, repo, write, files } = setup(context)
  write('repo/app/.claude/settings.json', {
    extraKnownMarketplaces: { remote: { source: { source: 'github', repo: 'a/b' } } },
    enabledPlugins: { 'far@remote': true, 'broken@shop': true, 'partial@shop': true, 'nowhere': true },
  })
  write('installed/broken/hooks/hooks.json', '{ "hooks": ')
  write('installed/partial/.claude-plugin/plugin.json', { hooks: './gone.json' })
  write('state/plugins/installed_plugins.json', { plugins: {
    'broken@shop': [{ installPath: join(root, 'installed/broken') }], 'partial@shop': [{ installPath: join(root, 'installed/partial') }],
  } })
  const unread = (name: string) => ({ name, readable: false })
  assert.deepEqual(await inspectDirectory(repo, files), {
    trusted: ['/yes'], runs: [], widens: [], unreadable: [], layers: [repo], plugins: ['far@remote', 'broken@shop', 'partial@shop', 'nowhere'].map(unread),
  })
})

test('a Session can start as an agent of the user or the project, and what the project\'s ones bring is listed', async (context) => {
  const { root, repo, write, files } = setup(context)
  const agent = (path: string, name: string, more = '') => write(path, `---\nname: ${name}\ndescription: From ${path}\n${more}---\nHello`)
  const own = join(root, 'state/agents')
  agent('state/agents/deep/mine.md', 'mine', 'permissionMode: some-new-mode\n')
  agent('state/agents/both.md', 'both')
  agent('.claude/agents/above.md', 'above')
  mkdirSync(join(root, 'repo/.git'), { recursive: true })
  agent('repo/.claude/agents/both.md', 'both', 'permissionMode: bypassPermissions\nmcpServers:\n  - named\n  - docs: { command: npx, args: [docs] }\n')
  agent('repo/app/.claude/agents/near.md', 'near', 'permissionMode: plan\nhooks:\n  Stop:\n    - hooks: [{ type: command, command: ./done.sh }]\n')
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
  const { runs, widens } = await inspectDirectory(repo, files)
  assert.deepEqual(runs, [
    { kind: 'hook', name: 'agent near: Stop', command: './done.sh' }, { kind: 'mcp-server', name: 'agent both: docs', command: 'npx docs' },
  ])
  assert.deepEqual(widens, [
    { name: 'agent near: permissionMode', value: 'plan' }, { name: 'agent both: permissionMode', value: 'bypassPermissions', mayActUnasked: true },
  ])
  const claude = claudeCode({ ...files, agents: own })
  const supplierId = brandString<SupplierId>('official')
  const start = { cwd: repo, supplierId, layers: [], plugins: [], directories: [], personaId: 'both', fallbackModelIds: ['a', 'b'] }
  assert.deepEqual(claude.launchArguments?.(start), ['--agent=both', '--fallback-model=a,b'])
  assert.deepEqual((await claude.personasIn?.(undefined))?.length, 2)
})

test('the directories it takes files from are those above that hold any, its MCP servers beyond the repository as well', async (context) => {
  const { root, repo, write, files } = setup(context)
  const layers = async () => (await inspectDirectory(repo, files)).layers.map(path => relative(root, path))
  mkdirSync(repo, { recursive: true })
  mkdirSync(join(root, 'repo/.git'))
  assert.deepEqual(await layers(), [])
  write('repo/app/.claude/settings.json', {})
  write('.claude/settings.json', {})
  assert.deepEqual(await layers(), ['repo/app'])
  write('repo/.claude/agents/one.md', 'Hello')
  assert.deepEqual(await layers(), ['repo/app', 'repo'])
  write('.mcp.json', {})
  assert.deepEqual(await layers(), ['repo/app', 'repo', ''])
})

test('Claude Code keeps its state beside its directory, or inside one set for it', () => {
  assert.deepEqual(claudeFiles('/set'), {
    state: '/set/.claude.json', settings: '/set/settings.json', plugins: '/set/plugins', sessions: '/set/sessions',
    projects: '/set/projects', agents: '/set/agents',
  })
  assert.ok(claudeFiles(undefined).plugins.endsWith('/.claude/plugins'))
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
