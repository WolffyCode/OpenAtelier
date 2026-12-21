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
    unreadable: [join(session, '.codex', 'config.toml')],
  })
})

test('without a root marker only the directory itself is read', async () => {
  const session = join(root, 'loose', 'inner')
  write(join(root, 'loose', '.codex', 'config.toml'), server('parent'))
  write(join(session, '.codex', 'config.toml'), server('own'))
  const report = await inspectDirectory(session, userConfig)
  assert.deepEqual(report.runs, [{ kind: 'mcp-server', name: 'own', command: 'node own.mjs' }])
  // Markers set in the user's configuration take the place of `.git`.
  write(userConfig, 'project_root_markers = [".project"]\n')
  writeFileSync(join(root, 'loose', '.project'), '')
  assert.deepEqual((await inspectDirectory(session, userConfig)).runs.map(run => run.name), ['parent', 'own'])
})

test('a project the user trusted in Codex is trusted for the directory and its project root only', async () => {
  const repo = join(root, 'repo')
  const session = join(repo, 'app')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(session)
  write(userConfig, `[projects."${repo}"]\ntrust_level = "trusted"\n[projects."${join(root, 'other')}"]\ntrust_level = "trusted"\n`)
  assert.deepEqual((await inspectDirectory(session, userConfig)).trusted, [session])
  write(userConfig, `[projects."${repo}"]\ntrust_level = "untrusted"\n`)
  assert.deepEqual((await inspectDirectory(session, userConfig)).trusted, [])
  write(userConfig, 'projects = ')
  const unreadable = await inspectDirectory(session, userConfig)
  assert.deepEqual([unreadable.trusted, unreadable.unreadable], [[], [userConfig]])
})
