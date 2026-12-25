/** Places Sessions are kept in, each a provider of its own to the daemon: none is forgotten, and each is told once. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { isProviderOf, storeProvider } from '../src/supplier-names.ts'
import type { privateConfig } from '../src/policy.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { fixture, readJson } from './fixture.ts'

type Settings = ReturnType<typeof privateConfig>
const signal = new AbortController().signal
const places = { CLAUDE_CONFIG_DIR: '/work/claude' }
const work = storeProvider('claude', places)
const second = storeProvider('claude', { CLAUDE_CONFIG_DIR: '/second/claude' })

test('a place names one provider, tells nothing of itself, and is only taken for its own agent', () => {
  assert.equal(storeProvider('claude', undefined), 'claude')
  assert.equal(storeProvider('claude', { A: '1', B: '2' }), storeProvider('claude', { B: '2', A: '1' }))
  assert.notEqual(work, second)
  assert.doesNotMatch(work, /work/u)
  assert.deepEqual(['claude', work, 'claude-code', 'codex', storeProvider('codex', places)].map(id => isProviderOf('claude', id)), [
    true, true, false, false, false,
  ])
})

test('a daemon that runs is told of a new place once and goes on, and one started later has it from the start', async (context) => {
  const { config, configFile, starts, told, runtime } = fixture(context)
  // Before there is a daemon it is only remembered.
  await runtime.keepStore('claude', places)
  assert.deepEqual([starts.length, told], [0, []])
  const lease = await runtime.acquire(signal)
  const { claude, [work]: store } = (readJson(configFile) as Settings).agents.providers as Record<string, object>
  assert.deepEqual(claude, { enabled: true })
  assert.deepEqual(store, {
    extends: 'claude', label: work, env: places, models: [{ id: 'unlisted', label: 'unlisted' }], enabled: true,
  })
  await runtime.keepStore('claude', { CLAUDE_CONFIG_DIR: '/second/claude' })
  await runtime.keepStore('claude', { CLAUDE_CONFIG_DIR: '/second/claude' })
  assert.deepEqual([told, lease.lost.aborted, starts.length], [[[second]], false, 1])
  // The next Host finds the daemon as it left it, and takes it over.
  await new PaseoRuntime(config).acquire(signal)
  assert.deepEqual([starts.length, told.length], [1, 1])
})

test('a daemon that was not told, because its connection was gone, is told by the next one', async (context) => {
  const { config, runtime, starts, told } = fixture(context)
  await runtime.acquire(signal)
  const other = new PaseoRuntime(config)
  await other.keepStore('claude', places)
  assert.deepEqual(told, [])
  await other.acquire(signal)
  assert.deepEqual([told, starts.length], [[[work]], 1])
})

test('a launcher of another agent keeps its base, its environment and its refused tools in every place, and is never started to look', async (context) => {
  const { config, configFile } = fixture(context)
  const launcher = { extends: 'claude', env: { A: '1' }, models: [{ id: 'm', label: 'M' }], disallowedTools: ['Bash'] }
  const runtime = new PaseoRuntime({ ...config, providers: { launcher } })
  await runtime.keepStore('launcher', places)
  await runtime.acquire(signal)
  const { providers } = (readJson(configFile) as Settings).agents
  const store = (providers as Record<string, object>)[storeProvider('launcher', places)]
  assert.partialDeepStrictEqual(store, {
    extends: 'claude', command: ['/usr/bin/true'], env: { A: '1', ...places }, models: launcher.models, disallowedTools: ['Bash'],
  })
  await assert.rejects(runtime.keepStore('codex', places), /Unknown provider: codex/)
})
