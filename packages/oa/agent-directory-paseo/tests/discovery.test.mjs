/** Installation checks against a fake daemon and a private, explicit command table. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { isolation } from '../../../../openatelier/tests/0311/isolation.mjs'
import { network } from '../../../../openatelier/tests/0311/process-tree.mjs'

const fixtures = new URL('../../../../openatelier/tests/0311/', import.meta.url)
const preload = new URL('guard.mjs', fixtures).href
const script = fileURLToPath(new URL('fake-cli.mjs', fixtures))
const lookups = []
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('@anthropic-ai/claude-agent-sdk-')) {
      lookups.push(specifier)
      throw new Error('Native package lookup')
    }
    return nextResolve(specifier, context)
  },
})
const { inspectClaude } = await import('../src/discovery.ts')
test.after(() => hook.deregister())

function executable(bin) {
  const path = join(bin, 'claude')
  const args = [process.execPath, '--import', preload, script]
  const quoted = args.map(arg => "'" + arg.replaceAll("'", "'\\''") + "'")
  writeFileSync(path, '#!/bin/sh\nexec ' + quoted.join(' ') + ' "$@"\n', { flag: 'wx', mode: 0o700 })
  return path
}

function fakePaseo(env, claudeBinary) {
  return {
    async inspectProviderInstallation(provider, options) {
      assert.equal(provider, 'claude')
      assert.deepEqual(options, { refresh: true })
      const child = spawn(claudeBinary ?? 'claude', ['--version'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
      const result = { provider, requestId: 'fixture', error: null }
      let output = ''
      child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
      try {
        const [code] = await once(child, 'close')
        assert.equal(code, 0)
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error
        }
        return { ...result, installation: { inspection: { status: 'not_installed' } } }
      }
      const version = output.trim().split(' ')[0]
      return { ...result, installation: { inspection: { status: 'installed', version } } }
    },
  }
}

async function probe(context, scenario) {
  const { root, env } = isolation(context)
  const capture = await network(context, root, scenario)
  const settings = { ...capture.settings, role: 'claude', generation: 1 }
  env.OA_TEST_NETWORK = JSON.stringify(settings)
  writeFileSync(settings.journal, '', { mode: 0o600, flag: 'wx' })
  if (scenario !== 'missing-path') {
    executable(env.PATH)
  }
  const absent = join(root, 'absent', 'claude')
  const binary = scenario === 'missing-override' ? absent : undefined
  const status = await inspectClaude(fakePaseo(env, binary))
  const { events, escaped } = capture.read()
  assert.equal(escaped, 0)
  assert.equal(events.filter(entry => ['platform-lookup', 'blocked'].includes(entry.event)).length, 0)
  assert.deepEqual(lookups, [])
  return { status, events }
}

for (const scenario of ['missing-path', 'missing-override']) {
  test(scenario + ' reports not-installed without SDK fallback', async context => {
    const { status, events } = await probe(context, scenario)
    assert.deepEqual(status, { availability: 'not-installed' })
    assert.deepEqual(events, [])
  })
}

test('available fixture resolves only its synthetic version', async context => {
  const { status, events } = await probe(context, 'installed')
  assert.deepEqual(status, { availability: 'installed', version: '2.1.326' })
  assert.deepEqual(events.map(entry => entry.event), ['ready', 'version', 'exit'])
})

test('a native SDK resolution attempt is observable even if the caller handles failure', () => {
  const sentinel = '@anthropic-ai/claude-agent-sdk-fixture'
  assert.throws(() => import.meta.resolve(sentinel), /Native package lookup/)
  assert.deepEqual(lookups.splice(0), [sentinel])
})

test('diagnosis failure is distinct from a missing command', async () => {
  const client = {
    async inspectProviderInstallation() {
      return { provider: 'claude', requestId: 'fixture', error: null,
        installation: { inspection: { status: 'error', message: 'synthetic' } } }
    },
  }
  assert.deepEqual(await inspectClaude(client), { availability: 'error' })
})
