/** Offline web-profile fixture for headless canvas tests. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { initProfile, loadOverlayPatches, PROFILES_DIR } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { configureDesktopEnvironment, desktopIdentity, desktopPaths, initializeDesktopRoot } from '../../../identity/index.mjs'
import { localClientBranding } from '../../../../../apps/desktop/scripts/local-client-branding.ts'
import { SmokeChannel } from '../../../../../apps/desktop/scripts/smoke-channel.ts'

const loopback = '127.0.0.1'
const fixtureRoot = import.meta.dirname
const startupTimeoutMs = 60_000
const shutdownTimeoutMs = 10_000
const modelKey = 'canvas-fixture-key'
const webAnnouncement = 'dsh web: '
const deploymentPatch = 'openatelier.patch.yml'
/**
 * A trusted authority no browser ever uses: trusting a non-loopback authority makes the directory picker resolve the
 * in-page dialog a page can drive, not the native chooser. Given as `--trusted-host` rather than through the web smoke's
 * `pin-browse-picker.overlay.yml`, because that overlay replaces the connection row's whole Config and so drops the
 * deployment's reconnect timing (`recovery`).
 */
const browsePickerHost = 'directory-picker.preview.invalid'

/**
 * Stand in for the command-line tools of the code hosts, found before any that are installed, so no suite uses the
 * sign-ins of whoever runs it. They say that nobody is signed in; a suite that shows change requests writes its own there.
 * @param home - the isolated home.
 * @returns their folder.
 */
function codeHostTools(home: string): string {
  const folder = join(home, 'code-host-tools')
  mkdirSync(folder)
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
    HOME: home, PATH: [codeHostTools(home), process.env.PATH].join(delimiter), DSH_AGENTS_HOME: join(home, 'agents'), ...branding,
  }
  // As the application does before anything writes there: the private root and its channel marker.
  initializeDesktopRoot(identity, paths, branding.DSH_CLIENT_PRODUCT_VERSION)
  configureDesktopEnvironment(env, identity, { ...paths, documents }, branding.DSH_CLIENT_PRODUCT_VERSION)
  installDeploymentLayer(paths.home)
  return { home, env }
}

/** Package name of the fixture bundle that carries the OpenAtelier deployment patch. */
const deploymentBundle = '@openatelier/test-deployment'

/**
 * Put the OpenAtelier deployment patch where the packaged application has it: in a bundle layer, beneath the user's
 * own patch layer and the command-line overlays. In the application `openatelier.patch.yml` ships in the
 * `@deepseek-ai/dsh-desktop-host` bundle beside that bundle's desktop-only `cordis.patch.yml`; this bundle stands in
 * only for the layer's position, so Settings sees the deployment's values as the base beneath the user layer.
 * @param dshHome - the isolated Harness home.
 */
function installDeploymentLayer(dshHome: string): void {
  const profileDir = join(dshHome, PROFILES_DIR, 'web')
  initProfile(profileDir, [...PROFILE_TEMPLATES.web!.bundles, deploymentBundle])
  const bundleDir = join(profileDir, 'node_modules', deploymentBundle)
  mkdirSync(bundleDir, { recursive: true })
  const manifest = { name: deploymentBundle, version: '0.0.0', private: true, dsh: { bundle: { patch: deploymentPatch } } }
  writeFileSync(join(bundleDir, 'package.json'), JSON.stringify(manifest))
  // A link keeps the fixture on the repository's current deployment patch.
  symlinkSync(resolve('apps/desktop-host', deploymentPatch), join(bundleDir, deploymentPatch))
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
  return {
    child, diagnostics, stop,
    url: ready.promise.finally(() => { clearTimeout(timer) }).catch(async (error: unknown) => {
      await stop()
      throw error
    }),
  }
}

/** Start the keyed Messages endpoint independently of the Host so request counts span restarts.
 * @param sandbox - Temporary directories owned by the test.
 * @returns Local provider URL, synthetic credential, HTTP outcomes and teardown.
 */
export async function startKeyedModel(sandbox: Sandbox) {
  const model = launch(sandbox, [
    '--import', 'tsx', '--import', join(fixtureRoot, 'mock-audit.mjs'), 'packages/test-support/llm-mock-server/src/bin.ts',
    '--host', loopback, '--port', '0', '--api-key', modelKey, '--sequence', 'success', '--repeat-last',
  ], (line) => {
    const event = JSON.parse(line) as { type: string; baseURL?: string }
    if (event.type === 'ready') return event.baseURL
    return undefined
  })
  const baseURL = await model.url
  const report = join(sandbox.home, 'model-requests.jsonl')
  return {
    baseURL, key: modelKey, stop: model.stop,
    requests() {
      if (!existsSync(report)) return []
      return readFileSync(report, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { path: string; status: number })
    },
  }
}

/** Launch the source Web profile using only the local fixture endpoints.
 * @param sandbox - Temporary directories retained across restarts.
 * @param options - Probe overlay and optional keyed model. Omission selects fixed replies.
 * @returns Login URL and a teardown that validates the complete network record.
 */
export async function startCanvasWeb(sandbox: Sandbox, options: {
  /** Reuse the first ephemeral port across restarts to preserve the browser storage origin. */
  port?: string
  probe?: string
  /** Further patches, applied before the probe. */
  overlays?: readonly string[]
  scripted?: boolean
  model?: Awaited<ReturnType<typeof startKeyedModel>>
}) {
  const { model, probe } = options
  const env = { ...sandbox.env }
  if (model) {
    const endpoint = new URL(model.baseURL)
    assert.equal(endpoint.hostname, loopback)
    assert.equal(endpoint.pathname, '/v1')
    env.OA_TEST_MESSAGES_URL = model.baseURL
  }
  const fixture = options.scripted ? 'scripted-model.patch.yml' : 'fixed-model.patch.yml'
  const patches = [
    ...(options.overlays ?? []),
    ...(probe ? [probe] : []),
    join(fixtureRoot, model ? 'keyed-model.patch.yml' : fixture),
  ]
  const network = new SmokeChannel(sandbox.home, env)
  const host = launch({ home: sandbox.home, env }, [
    '--import', 'tsx/esm', '--import', resolve('apps/desktop/scripts/smoke-network.mjs'),
    'apps/cli/src/bin.ts', '--profile', 'web',
    ...patches.flatMap(path => ['--patch', resolve(path)]),
    '--host', loopback, '--port', options.port ?? '0', '--trusted-host', browsePickerHost, '--no-open',
  ], line => line.startsWith(webAnnouncement) ? line.slice(webAnnouncement.length) : undefined)
  host.child.on('message', network.attach(host.child))
  const url = await host.url
  try {
    await network.check(model?.baseURL ?? url)
  } catch (error) {
    await host.stop()
    throw error
  }
  return {
    url,
    async stop() {
      await host.stop()
      network.finish()
      const warnings = host.diagnostics.filter(line => /dsh: warning:|did not activate|\b(?:pending|failed) \(/u.test(line))
      assert.deepEqual(warnings, [])
    },
  }
}
