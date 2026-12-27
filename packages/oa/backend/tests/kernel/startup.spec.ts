import assert from 'node:assert/strict'
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { daemonLaunchEnvironment, readDaemonConfigSummary } from '@getpaseo/server/daemon-control'
import { test } from 'vitest'
import { privateSupervisor } from '../../src/kernel/private-server.ts'
import { supervisorLaunch } from '../../src/kernel/environment.ts'
import { ChannelFiles, IdentityConflict } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'

test('managed launch retains login values and caller identity, not host or daemon settings', (context) => {
  const installation = desktop(context)
  const { home } = new ChannelFiles(installation)
  const login = {
    ...installation.environment, USER: 'fixture', CUSTOM_EMPTY: '', CODEX_HOME: join(home, 'custom'),
    PASEO_AGENT_ID: 'sample', PASEO_WORKSPACE_ID: 'workspace', PASEO_AGENT_CWD: home,
  }
  const host = {
    ...login, PASEO_CLI: 'other', PASEO_HOME: 'other', PASEO_LISTEN: 'other', PASEO_HOST: 'other', PASEO_DESKTOP_MANAGED: '1',
    OA_CHANNEL: 'other', DSH_HOME: 'other', PASEO_RELAY_ENABLED: '1', PORT: '1', MCP_DEBUG: '1',
  }
  const launch = supervisorLaunch(Object.freeze(host), home, 'electron')
  const env = daemonLaunchEnvironment(launch)
  assert.deepEqual(env, {
    ...login, PASEO_HOME: home, PASEO_CLI: join(home, 'oa-bin', 'paseo'),
    PATH: [join(home, 'oa-bin'), login.PATH].join(delimiter), ELECTRON_RUN_AS_NODE: '1',
  })
  assert.equal(daemonLaunchEnvironment(supervisorLaunch({}, home, 'node')).PATH, join(home, 'oa-bin'))
})

test('only the first launch writes a private config; later launches preserve edits byte for byte', async (context) => {
  const files = new ChannelFiles(desktop(context))
  const config = join(files.home, 'config.json')
  files.configure()
  assert.equal(statSync(config).mode & 0o777, 0o600)
  assert.equal((await readDaemonConfigSummary(files.home)).configuredListen, join(files.home, 'daemon.sock'))
  const off = { enabled: false }
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), {
    daemon: { listen: files.listen, relay: off, usage: off },
    features: { webUi: off, dictation: off, voiceMode: off },
    pluginsEnabled: false,
    agents: { providers: { copilot: off, opencode: off, pi: off, omp: off, mock: off, 'mock-slow': off } },
  })
  const edited = JSON.stringify({ daemon: { listen: files.listen }, agents: { resumeOnStartup: true } }, null, 2)
  writeFileSync(config, edited)
  const before = statSync(config)
  files.configure()
  assert.equal(readFileSync(config, 'utf8'), edited)
  assert.equal(statSync(config).ino, before.ino)
})

test('a wrong channel, shared home or redirected marker is refused before use', (context) => {
  const installation = desktop(context)
  const { root } = installation
  const home = join(root, 'paseo')
  assert.throws(() => new ChannelFiles({ ...installation, channel: 'beta' }), IdentityConflict)
  assert.equal(existsSync(home), false)
  mkdirSync(home)
  chmodSync(home, 0o755)
  assert.throws(() => new ChannelFiles(installation), IdentityConflict)
  chmodSync(home, 0o700)
  linkSync(join(root, 'oa-root.json'), join(root, 'extra'))
  assert.throws(() => new ChannelFiles(installation), IdentityConflict)
})

test('never follows a redirected config or falls back to the public daemon', (context) => {
  const files = new ChannelFiles(desktop(context))
  const config = join(files.home, 'config.json')
  writeFileSync(config, '{}', { mode: 0o600 })
  assert.throws(() => { files.configure() }, IdentityConflict)
  assert.equal(readFileSync(config, 'utf8'), '{}')
  const other = new ChannelFiles(desktop(context))
  symlinkSync(config, join(other.home, 'config.json'))
  assert.throws(() => { other.configure() }, IdentityConflict)
})


test('the packaged server reads its own external built-ins, never a copy from the archive', (context) => {
  const { root } = desktop(context)
  const entry = join(root, 'app.asar', 'server', 'dist', 'scripts', 'supervisor-entrypoint.js')
  assert.equal(privateSupervisor(entry, '0.22.4', root), entry)
})
