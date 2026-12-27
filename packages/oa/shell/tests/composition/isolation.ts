/** Offline web-profile fixture for headless canvas tests. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { configureDesktopEnvironment, desktopIdentity, desktopPaths, initializeDesktopRoot } from '../../../identity/index.mjs'
import { localClientBranding } from '../../../../../apps/desktop/scripts/local-client-branding.ts'
import { SmokeChannel } from '../../../../../apps/desktop/scripts/smoke-channel.ts'

const loopback = '127.0.0.1'
const fixtureRoot = import.meta.dirname
const startupTimeoutMs = 60_000
/** The product gives the paseo service time to stop before it leaves it. */
const shutdownTimeoutMs = 20_000
const webAnnouncement = 'dsh web: '
const deploymentPatch = 'openatelier.patch.yml'
/** Nobody installs an agent's command here, as they do beside Node or in a folder of their own. */
const systemFolders = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']

/**
 * The only commands a Host of a suite finds by name besides the system's: Node, and stand-ins for those of the code
 * hosts, which say that nobody is signed in; a suite that shows change requests writes its own there. An agent's command
 * is never found, so no suite starts the one of whoever runs it on their account; a suite that needs one brings it.
 * @param home - the isolated home.
 * @returns the folder of the commands.
 */
function ownCommands(home: string): string {
  const folder = join(home, 'code-host-tools')
  mkdirSync(folder)
  symlinkSync(process.execPath, join(folder, 'node'))
  for (const tool of ['gh', 'glab']) {
    const path = join(folder, tool)
    writeFileSync(path, `#!/bin/sh\necho "To get started, please run: ${tool} auth login" >&2\nexit 4\n`)
    chmodSync(path, 0o755)
  }
  return folder
}

/** Create a fresh environment for one test, reusable across its Host restarts.
 * @returns Isolated home, documents and application data with no inherited credentials.
 */
export function isolatedEnvironment() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-web-')))
  const documents = join(home, 'documents')
  mkdirSync(documents)
  const identity = desktopIdentity()
  const paths = desktopPaths(identity, home, join(home, 'data'))
  const branding = localClientBranding({})
  const env: NodeJS.ProcessEnv = {
    HOME: home, PATH: [ownCommands(home), ...systemFolders].join(delimiter), DSH_AGENTS_HOME: join(home, 'agents'), ...branding,
  }
  // As the application does before anything writes there: the private root and its channel marker.
  initializeDesktopRoot(identity, paths, branding.DSH_CLIENT_PRODUCT_VERSION)
  configureDesktopEnvironment(env, identity, { ...paths, documents }, branding.DSH_CLIENT_PRODUCT_VERSION)
  return { home, env }
}

/**
 * @param id - a row id.
 * @returns that row of the OpenAtelier deployment patch as written (`!!js` values unevaluated); undefined when the
 * patch does not change it.
 */
export function deploymentRow(id: string) {
  return loadOverlayPatches('web', resolve('apps/desktop-host', deploymentPatch)).find(row => row.id === id)
}

type Sandbox = ReturnType<typeof isolatedEnvironment>

function launch(sandbox: Sandbox, args: string[], readyUrl: (line: string) => string | undefined) {
  const { home, env } = sandbox
  assert.ok(env.OA_DOCUMENTS_DIRECTORY)
  assert.equal(realpathSync(env.OA_DOCUMENTS_DIRECTORY), join(home, 'documents'))
  assert.equal(env.HOME, home)
  assert.equal(env.DSH_TELEMETRY_DISABLED, '1')
  for (const folder of [env.DSH_HOME, env.DSH_AGENTS_HOME, env.OA_DATA_ROOT]) {
    assert.ok(folder && resolve(folder).startsWith(home + sep))
  }
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const ready = Promise.withResolvers<string>()
  const diagnostics: string[] = []
  const timer = setTimeout(() => { ready.reject(new Error('Fixture startup timed out')) }, startupTimeoutMs)
  child.once('error', ready.reject)
  const closed = new Promise<void>((resolveClose) => {
    child.once('close', (code) => {
      ready.reject(new Error(`Fixture exited during startup (${String(code)}): ${diagnostics.join('\n')}`))
      resolveClose()
    })
  })
  assert.ok(child.stdout && child.stderr)
  createInterface({ input: child.stderr }).on('line', line => diagnostics.push(line))
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const url = readyUrl(line)
      if (!url) {
        diagnostics.push(line)
        return
      }
      const target = new URL(url)
      assert.equal(target.hostname, loopback)
      assert.equal(target.protocol, 'http:')
      assert.ok(target.port)
      ready.resolve(url)
    } catch (error) {
      ready.reject(error)
    }
  })
  const stop = async () => {
    clearTimeout(timer)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    const deadline = setTimeout(() => child.kill('SIGKILL'), shutdownTimeoutMs)
    try {
      await closed
      assert.notEqual(child.signalCode, 'SIGKILL', 'Fixture did not shut down gracefully')
    } finally {
      clearTimeout(deadline)
    }
  }
  /** Ends it as a crash does: nothing of its own shutdown runs. */
  const crash = async () => {
    child.kill('SIGKILL')
    await closed
  }
  return {
    child, diagnostics, stop, crash,
    url: ready.promise.finally(() => { clearTimeout(timer) }).catch(async (error: unknown) => {
      await stop()
      throw error
    }),
  }
}

/** Launch the source Web profile using only the local fixture endpoints.
 * @param sandbox - Temporary directories retained across restarts.
 * @param options - Probe overlay, and what goes under it.
 * @returns Login URL, a crash of the Host, and a teardown that validates the complete network record.
 */
export async function startCanvasWeb(sandbox: Sandbox, options: {
  /** Reuse the first ephemeral port across restarts to preserve the browser storage origin. */
  port?: string
  probe?: string
  /** Further patches, applied before the probe. */
  overlays?: readonly string[]
}) {
  const { env } = sandbox
  const patches = [
    // What the markets list is on the network, which no test may reach.
    join(fixtureRoot, 'no-market.patch.yml'),
    ...(options.overlays ?? []),
    ...(options.probe ? [options.probe] : []),
  ]
  const network = new SmokeChannel(sandbox.home, env)
  const host = launch(sandbox, [
    '--import', 'tsx/esm', '--import', resolve('apps/desktop/scripts/smoke-network.mjs'),
    'packages/oa/web-host/start.ts', '--profile', 'web',
    ...patches.flatMap(path => ['--patch', resolve(path)]),
    '--host', loopback, '--port', options.port ?? '0', '--no-open',
  ], line => line.startsWith(webAnnouncement) ? line.slice(webAnnouncement.length) : undefined)
  host.child.on('message', network.attach(host.child))
  const url = await host.url
  try {
    await network.check(url)
  } catch (error) {
    await host.stop()
    throw error
  }
  return {
    url, crash: host.crash,
    async stop() {
      await host.stop()
      network.finish()
      const warnings = host.diagnostics.filter(line => /dsh: warning:|did not activate|\b(?:pending|failed) \(/u.test(line))
      assert.deepEqual(warnings, [])
    },
  }
}
