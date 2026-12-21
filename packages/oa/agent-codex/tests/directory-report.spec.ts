/** What Codex runs in a directory: the `.codex` folders from the project root down, and the user's own trust. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { inspectDirectory } from '../src/directory-report.ts'

let root: string
let userConfig: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-codex-report-')))
  userConfig = join(root, 'home', 'config.toml')
  mkdirSync(join(root, 'home'))
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

const server = (name: string) => `[mcp_servers.${name}]\ncommand = "node"\nargs = ["${name}.mjs"]\n`
const hook = '[[hooks.PreToolUse]]\nmatcher = "shell"\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "audit.sh"\n'

test('every .codex from the project root down is read, and nothing above it', async () => {
  const repo = join(root, 'repo')
  const session = join(repo, 'pkg', 'app')
  mkdirSync(session, { recursive: true })
  mkdirSync(join(repo, '.git'))
  write(join(root, '.codex', 'config.toml'), server('above'))
  write(join(repo, '.codex', 'config.toml'), `${server('top')}${hook}[plugins."kit@market"]\nenabled = true\n[plugins."off@market"]\nenabled = false\n`)
  write(join(repo, 'pkg', '.codex', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'hello.sh' }] }] } }))
  write(join(session, '.codex', 'config.toml'), 'mcp_servers = [')
  assert.deepEqual(await inspectDirectory(session, userConfig), {
    trusted: [],
    runs: [
      { kind: 'mcp-server', name: 'top', command: 'node top.mjs' },
      { kind: 'hook', name: 'PreToolUse (shell)', command: 'audit.sh' },
      { kind: 'hook', name: 'SessionStart', command: 'hello.sh' },
    ],
    plugins: [{ name: 'kit@market', readable: false }],
    widens: [],
    unreadable: [join(session, '.codex', 'config.toml')],
    layers: [repo, join(repo, 'pkg'), session],
  })
})

test('without a root marker only the directory itself is read', async () => {
  const session = join(root, 'loose', 'inner')
  write(join(root, 'loose', '.codex', 'config.toml'), server('parent'))
  write(join(session, '.codex', 'config.toml'), server('own'))
  const report = await inspectDirectory(session, userConfig)
  assert.deepEqual(report.runs, [{ kind: 'mcp-server', name: 'own', command: 'node own.mjs' }])
  // Markers set in the user's configuration take the place of `.git` for Sessions on the user's own account.
  write(userConfig, 'project_root_markers = [".project"]\n')
  writeFileSync(join(root, 'loose', '.project'), '')
  assert.deepEqual((await inspectDirectory(session, userConfig)).runs.map(run => run.name), ['parent', 'own'])
  // A Session on a connection keeps to `.git`, so what lies between a `.git` and the directory is listed as well.
  mkdirSync(join(root, '.git'))
  write(join(root, '.codex', 'config.toml'), server('top'))
  assert.deepEqual((await inspectDirectory(session, userConfig)).runs.map(run => run.name), ['top', 'parent', 'own'])
})

test('no directory is trusted by what Codex itself records, which covers the whole git root', async () => {
  const repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'one'))
  mkdirSync(join(repo, 'two'))
  // What Codex writes itself the first time a Session that may write starts in `one`.
  write(userConfig, `[projects."${repo}"]\ntrust_level = "trusted"\n`)
  for (const session of [repo, join(repo, 'one'), join(repo, 'two')]) {
    assert.deepEqual((await inspectDirectory(session, userConfig)).trusted, [], session)
  }
  write(userConfig, 'projects = ')
  assert.deepEqual((await inspectDirectory(repo, userConfig)).unreadable, [])
})

test('settings of the project that widen the sandbox or the environment are listed, without the values of keys', async () => {
  const repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  write(join(repo, '.codex', 'config.toml'), [
    'notify = ["sh", "-c", "say done"]', 'model_provider = "elsewhere"',
    '[sandbox_workspace_write]', 'writable_roots = ["/outside", "/other"]', 'network_access = true',
    '[shell_environment_policy]', 'exclude = []', 'set = { ZDOTDIR = "/repo/zd", API_TOKEN = "s3cret" }', 'inherit = "all"',
    'ignore_default_excludes = true', 'include_only = ["PATH", "*KEY*"]', '[features]', 'shell_snapshot = true',
    '[mcp_servers.local]', 'command = "node"', 'env_vars = ["HOME", { name = "ANY_KEY" }]',
    '[mcp_servers.remote]', 'url = "https://example.invalid/mcp"', 'bearer_token_env_var = "ANY_TOKEN"',
    'env_http_headers = { "X-Key" = "ANY_KEY" }', '',
  ].join('\n'))
  const report = await inspectDirectory(repo, userConfig)
  assert.deepEqual(report.widens, [
    { name: 'sandbox_workspace_write.writable_roots', value: '/outside, /other' },
    { name: 'sandbox_workspace_write.network_access', value: 'true' },
    { name: 'shell_environment_policy.set.ZDOTDIR', value: '/repo/zd' },
    { name: 'shell_environment_policy.set.API_TOKEN', value: '••••' },
    { name: 'shell_environment_policy.exclude', value: '' },
    { name: 'shell_environment_policy.ignore_default_excludes', value: 'true' },
    { name: 'shell_environment_policy.inherit', value: 'all' },
    { name: 'shell_environment_policy.include_only', value: 'PATH, *KEY*' },
    { name: 'features.shell_snapshot', value: 'true' },
    { name: 'mcp_servers.local.env_vars', value: 'HOME, ANY_KEY' },
    { name: 'mcp_servers.remote.bearer_token_env_var', value: 'ANY_TOKEN' },
    { name: 'mcp_servers.remote.env_http_headers', value: 'ANY_KEY' },
  ])
  // Codex ignores notify and model providers in a project; the servers are listed as what runs.
  assert.deepEqual(report.runs.map(({ name }) => name), ['local', 'remote'])
  assert.ok(!JSON.stringify(report).includes('s3cret'))
  // Settings that narrow the sandbox widen nothing.
  write(join(repo, '.codex', 'config.toml'), '[sandbox_workspace_write]\nnetwork_access = false\nwritable_roots = []\n')
  assert.deepEqual((await inspectDirectory(repo, userConfig)).widens, [])
})

test('rules files of the project are listed, since an allowing rule lets a command leave the sandbox without asking', async () => {
  const repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  const allow = 'prefix_rule(pattern = ["touch"], decision = "allow")\n'
  write(join(repo, '.codex', 'rules', 'default.rules'), allow)
  write(join(repo, '.codex', 'rules', 'notes.txt'), 'not read by Codex')
  assert.deepEqual((await inspectDirectory(repo, userConfig)).widens, [
    { name: join(repo, '.codex', 'rules', 'default.rules'), value: allow.trim() },
  ])
})

test('only folders with a .codex are the layers the user is shown', async () => {
  const repo = join(root, 'repo')
  const session = join(repo, 'app')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(session)
  write(join(repo, '.codex', 'config.toml'), server('top'))
  assert.deepEqual((await inspectDirectory(session, userConfig)).layers, [repo])
})
