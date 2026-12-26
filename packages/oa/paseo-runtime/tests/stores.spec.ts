/** Places Sessions are kept in, each a provider of its own to the daemon: none is forgotten, and each is told once. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { isProviderOf, type OwnProvider, storeProvider } from '../src/supplier-names.ts'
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

/** A connection as the daemon is told of it. */
const connection = (label: string, more: Partial<OwnProvider> = {}): OwnProvider => ({
  places, label, description: `About ${label}`, models: [{ id: 'm', label: 'M' }], ...more,
})
const elsewhere = connection('Second', { places: { CLAUDE_CONFIG_DIR: '/second/claude' } })

test('a daemon that runs is told of a new connection once and goes on, and one started later has it from the start', async (context) => {
  const { config, configFile, starts, told, runtime } = fixture(context)
  // Before there is a daemon it is only remembered.
  await runtime.setConnections('claude', [connection('Work')])
  assert.deepEqual([starts.length, told], [0, []])
  const lease = await runtime.acquire(signal)
  const { claude, [work]: store } = (readJson(configFile) as Settings).agents.providers as Record<string, object>
  assert.deepEqual(claude, { enabled: true })
  assert.deepEqual(store, { extends: 'claude', label: 'Work', description: 'About Work', env: places, models: [{ id: 'm', label: 'M' }], enabled: true })
  for (let time = 0; time < 2; time++) await runtime.setConnections('claude', [connection('Work'), elsewhere])
  assert.deepEqual([told, lease.lost.aborted, starts.length], [[[second]], false, 1])
  // The next Host finds the daemon as it left it, and takes it over.
  await new PaseoRuntime(config).acquire(signal)
  assert.deepEqual([starts.length, told.length], [1, 1])
})

test('a daemon that was not told, because its connection was gone, is told by the next one', async (context) => {
  const { config, runtime, starts, told } = fixture(context)
  await runtime.acquire(signal)
  const other = new PaseoRuntime(config)
  await other.setConnections('claude', [connection('Work')])
  assert.deepEqual(told, [])
  await other.acquire(signal)
  assert.deepEqual([told, starts.length], [[[work]], 1])
})

test('a connection that is gone keeps its Sessions, offers nothing, and is known again under its name once it is back', async (context) => {
  const { configFile, runtime } = fixture(context)
  type Known = Record<string, { label: string; description: string; models?: { id: string }[] }>
  const known = () => ((readJson(configFile) as Settings).agents.providers as Known)[work]
  // Without models of its own the daemon asks its command for them.
  await runtime.setConnections('claude', [connection('Work', { models: undefined } as never)])
  await runtime.acquire(signal)
  assert.deepEqual([known()?.label, known()?.models], ['Work', undefined])
  await runtime.setConnections('claude', [])
  assert.deepEqual([known()?.label, known()?.models?.map(({ id }) => id)], [work, ['unlisted']])
  assert.match(known()?.description ?? '', /earlier conversations only/u)
  await runtime.setConnections('claude', [connection('Work', { models: undefined } as never)])
  assert.deepEqual([known()?.label, known()?.models], ['Work', undefined])
  await assert.rejects(runtime.setConnections('unknown', []), /Unknown provider/u)
})

test('a connection with a command of its own is known by the one it has now, and is not started once it is gone', async (context) => {
  const { config, configFile, told, runtime } = fixture(context)
  const launcher = (supplierId: string, ...words: string[]) => connection(supplierId, { supplierId, command: ['/bin/launcher', ...words] })
  const [first, other] = ['first', 'other'].map(id => storeProvider('claude', places, id)) as [string, string]
  assert.equal(new Set([work, first, other]).size, 3)
  assert.deepEqual([first, other].map(id => isProviderOf('claude', id)), [true, true])
  const known = () => (readJson(configFile) as Settings).agents.providers as Record<string, { command?: string[] }>
  const commandOf = (id: string) => known()[id]?.command
  await runtime.setConnections('claude', [launcher('first', '--org', '7')])
  await runtime.acquire(signal)
  assert.deepEqual([commandOf(first), commandOf(other)], [['/bin/launcher', '--org', '7'], undefined])
  // Two in one place are two providers, and a change of a command reaches the daemon that runs, once.
  await runtime.setConnections('claude', [launcher('first', '--org', '7'), launcher('other', '--org', '8')])
  for (let time = 0; time < 2; time++) await runtime.setConnections('claude', [launcher('first', '--org', '9'), launcher('other', '--org', '8')])
  assert.deepEqual([commandOf(first), commandOf(other)], [['/bin/launcher', '--org', '9'], ['/bin/launcher', '--org', '8']])
  assert.deepEqual(told, [[other], [first]])
  // The next Host leaves the daemon the commands it has until it is told of others, and the journal holds none.
  const next = new PaseoRuntime(config)
  await next.acquire(signal)
  assert.deepEqual([commandOf(first), told.length], [['/bin/launcher', '--org', '9'], 2])
  assert.doesNotMatch(readFileSync(join(config.root, 'oa/contract/paseo-stores.json'), 'utf8'), /launcher|--org/u)
  await next.setConnections('claude', [launcher('other', '--org', '8')])
  assert.deepEqual([commandOf(first), commandOf(other)], [undefined, ['/bin/launcher', '--org', '8']])
})

test('the private daemon retains agent profiles across reattachment and restart', async (context) => {
  const { config, runtime, configFile, starts } = fixture(context)
  await runtime.acquire(signal)
  const profiles = [{ id: 'work', name: 'Work', provider: 'claude', model: 'opus', options: { fast_mode: true } }]
  const current = readJson(configFile) as Settings
  writeFileSync(configFile, JSON.stringify({ ...current, daemon: { ...current.daemon, agentProfiles: profiles } }))
  const other = new PaseoRuntime(config)
  await other.acquire(signal)
  assert.equal(starts.length, 1)
  await runtime.stop('quit', performance.now() + 10_000, signal)
  await runtime.acquire(signal)
  assert.equal(starts.length, 2)
  assert.deepEqual((readJson(configFile) as { daemon: { agentProfiles: unknown } }).daemon.agentProfiles, profiles)
})
