/** Two isolated services. Use only in a dedicated node:test process, one pair at a time. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { privatePath, unavailable } from '../../../../packages/oa/backend-core/paseo-bridge/tests/commands.ts'
import { deployment, discard, isolatedLogin } from '../../../apps/web/tests/deployment.ts'
import { install, observe } from './observe.mjs'
import { compareCli } from './compare.mjs'

const fixture = new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url)

function restoreEnvironment(environment) {
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env, environment)
}

/** A dedicated, serial test process can alternate between previously staged sides, never sharing a login. */
export async function withLogin(side, run) {
  const saved = { ...process.env }
  try {
    side.activate()
    return await run(side)
  } finally {
    restoreEnvironment(saved)
  }
}

export function stage(root, family, script) {
  assert.ok(['claude', 'codex'].includes(family))
  const { file, dataRoot, settings, bin } = deployment(root, family)
  const path = join(bin, family)
  const program = '#!' + process.execPath + '\n' + readFileSync(fixture, 'utf8')
  const model = 'fixture'
  const provider = family
  writeFileSync(path, program)
  const expected = { codex: unavailable, claude: unavailable, [family]: program }
  const executablePath = privatePath(bin, expected)
  const saved = { ...process.env }
  let home, login
  try {
    home = isolatedLogin(root, executablePath)
    login = { ...process.env }
  } finally {
    restoreEnvironment(saved)
  }
  const config = { workspacePath: settings.workspacePath, providers: [{ id: provider, family, model }] }
  writeFileSync(path + '.json', JSON.stringify({ ...script, model, family, home, trace: true, filesRoot: root }), { mode: 0o600 })
  writeFileSync(file, JSON.stringify(config))
  const verify = () => assert.equal(privatePath(bin, expected), login.PATH)
  verify()
  function activate() {
    verify()
    restoreEnvironment(login)
  }
  const read = () => readFileSync(join(home, 'cli.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
  return { root, dataRoot, file, config, home, provider, read, activate }
}

export function direct(side, run) {
  return withLogin(side, () => runDirect(side, run))
}

async function runDirect(side, run) {
  const { readConfiguration } = await import('../../../../packages/oa/backend-core/configuration/lib/index.js')
  const { localWorker } = await import('../../../../packages/oa/backend-core/guard/lib/index.js')
  const { createPaseoRuntime } = await import('../../../../packages/oa/paseo-service/runtime/lib/index.js')
  const { config } = readConfiguration(side.config)
  const worker = localWorker(side.dataRoot)
  const runtime = createPaseoRuntime({ ...config, host: {
    ...worker, start: program => worker.start({ ...program, ownsDescendants: true }), release: worker.stop,
  } })
  try {
    const connection = await runtime.connect()
    const workspace = await connection.workspace()
    return await run({ ...side, workspace, client: connection.client })
  } finally { await runtime.close() }
}

async function web(side, page, methods, run) {
  const { startWeb } = await import('../../../apps/web/src/server.ts')
  const app = await startWeb(side.file)
  try {
    const read = await observe(page, methods)
    const url = new URL(app.issueLaunchUrl())
    url.search = '?oa:chat'
    await page.goto(url.href)
    await run({ ...side, page, readCalls: read })
    return await read()
  } finally {
    await page.close().finally(() => app.close())
    globalThis.__oaCheck.records = undefined
  }
}

export async function pair({ family, script, page, methods, paseo, browser, check }) {
  install()
  assert.ok(['claude', 'codex'].includes(family))
  assert.ok(!process.env.PASEO_HOME && process.env.OA_DATA_ROOT)
  const root = realpathSync(mkdtempSync('/tmp/oa-pair-'))
  try {
    async function runSide(name, run) {
      const dir = join(root, name)
      mkdirSync(dir, { mode: 0o700 })
      const side = stage(dir, family, script)
      const value = await run(side)
      return { root: dir, trace: side.read(), value }
    }
    const a = await runSide('paseo', side => direct(side, paseo))
    const b = await runSide('web', side => withLogin(side, current => web(current, page, methods, browser)))
    compareCli(a, b)
    await check(a, b)
    return b.value
  } finally {
    for (const name of ['paseo', 'web']) discard(join(root, name))
    rmSync(root, { recursive: true, force: true })
  }
}
