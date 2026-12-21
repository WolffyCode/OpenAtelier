/** Installation checks against a fake daemon and a private, explicit command table. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { inspectInstallation } from '../src/discovery.ts'
import { join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { fileURLToPath } from 'node:url'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { network } from '../../../../openatelier/tests/0311/process-tree.ts'

const fixtures = new URL('../../../../openatelier/tests/0311/', import.meta.url)
const preload = new URL('guard.mjs', fixtures).href
/** Any command the shared fixture can play. */
const command = 'claude'
const script = fileURLToPath(new URL('fake-cli.mjs', fixtures))

type Inspector = Parameters<typeof inspectInstallation>[0]
type Reply = Awaited<ReturnType<Inspector['inspectProviderInstallation']>>
function executable(bin: string) {
  const path = join(bin, command)
  const args = [process.execPath, '--import', preload, script]
  const quoted = args.map(arg => "'" + arg.replaceAll("'", "'\\''") + "'")
  writeFileSync(path, '#!/bin/sh\nexec ' + quoted.join(' ') + ' "$@"\n', { flag: 'wx', mode: 0o700 })
  return path
}

function fakePaseo(env: NodeJS.ProcessEnv, binary?: string): Inspector {
  return {
    async inspectProviderInstallation(provider, options) {
      assert.equal(provider, command)
      assert.deepEqual(options, { refresh: true })
      const child = spawn(binary ?? command, ['--version'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
      const result = { provider, requestId: 'fixture', error: null }
      let output = ''
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
      try {
        const [code] = await once(child, 'close') as [number | null]
        assert.equal(code, 0)
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') {
          throw error
        }
        return { ...result, installation: { inspection: { status: 'not_installed' } } }
      }
      const [version] = output.trim().split(' ')
      assert.ok(version)
      return { ...result, installation: { inspection: { status: 'installed', version } } }
    },
  }
}

async function probe(context: TestContext, scenario: string) {
  const { root, env } = isolation(context)
  const capture = await network(context, root, scenario)
  const settings = { ...capture.settings, role: 'claude', generation: 1 }
  const launchEnv = { ...env, OA_TEST_NETWORK: JSON.stringify(settings) }
  writeFileSync(settings.journal, '', { mode: 0o600, flag: 'wx' })
  if (scenario !== 'missing-path') {
    executable(env.PATH)
  }
  const absent = join(root, 'absent', command)
  const binary = scenario === 'missing-override' ? absent : undefined
  const status = await inspectInstallation(fakePaseo(launchEnv, binary), command)
  const { events, escaped } = capture.read()
  assert.equal(escaped, 0)
  return { status, events }
}

for (const scenario of ['missing-path', 'missing-override']) {
  test(scenario + ' maps the fake inspection to not-installed', async (context) => {
    const { status, events } = await probe(context, scenario)
    assert.deepEqual(status, { availability: 'not-installed' })
    assert.deepEqual(events, [])
  })
}

test('available fixture resolves only its synthetic version', async (context) => {
  const { status, events } = await probe(context, 'installed')
  assert.deepEqual(status, { availability: 'installed', version: '2.1.326' })
  assert.deepEqual(events.map(entry => entry.event), ['ready', 'version', 'exit'])
})

const reply: Reply = { provider: command, error: null, installation: null }

test('an installed wrapper need not report a version', async () => {
  const installation = { inspection: { status: 'installed' } } as const
  const status = await inspectInstallation({ inspectProviderInstallation: async () => ({ ...reply, installation }) }, command)
  assert.deepEqual(status, { availability: 'installed' })
})

const failures: Reply[] = [
  reply,
  { ...reply, error: 'synthetic' },
  { ...reply, provider: 'codex' },
  { ...reply, installation: { inspection: { status: 'error', message: 'synthetic' } } },
]
test.each(failures)('indeterminate inspection %# differs from a missing command', async (result) => {
  const status = await inspectInstallation({ inspectProviderInstallation: async () => result }, command)
  assert.deepEqual(status, { availability: 'error' })
})
