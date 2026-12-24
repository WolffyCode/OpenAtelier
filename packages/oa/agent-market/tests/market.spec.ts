import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { PluginId } from '@openatelier/agent-contracts/extensions'
import { expect, it, vi } from 'vitest'
import type { AddedId } from '../src/types.ts'
import { MEGABYTE, never, openMarket, plugins, settled, told } from './open-market.ts'
import { GIT_MS, openShop, registryEntry, skillText } from './shop.ts'

it('adds a plugin, a skill and a server turned off, without running anything of them', { timeout: GIT_MS }, async () => {
  const shop = await openShop()
  const other = shop.repository('other', { 'sub/skills/far/SKILL.md': skillText('far'), 'hooks/post-checkout': '#!/bin/sh\ntouch /tmp/oa-market-ran\n', '.gitattributes': '* filter=run' })
  shop.repository('claude', plugins({ plugins: [
    ...(plugins()['.claude-plugin/marketplace.json'].plugins),
    { name: 'far', description: 'Far away', source: { source: 'git-subdir', url: `${shop.url}/git/other`, path: 'sub', sha: other } },
  ] }))
  shop.repository('skills', { 'skills/pdf/SKILL.md': skillText('pdf'), 'skills/pdf/scripts/a.sh': 'echo' })
  shop.servers = [registryEntry('io.x/one')]
  const { market, state, added, root, library } = await openMarket(shop, [['claude', 'git/claude', 'plugin'], ['skills', 'git/skills', 'skill'], ['registry', 'registry', 'mcp']])
  await market.servers('registry', '', undefined, never)
  for (const [source, id] of [['claude', 'kit'], ['claude', 'lsp'], ['claude', 'far'], ['skills', 'skills/pdf'], ['registry', 'io.x/one']] as const) market.add(source, id)
  await settled(state)
  expect((await told(state)).jobs).toEqual([])
  expect((await told(state)).lastDone).toMatchObject({ sequence: 5, kind: 'add', title: 'one' })
  const now = await added()
  expect(now.plugins).toMatchObject([
    { name: 'kit', enabled: false, status: 'ready', version: '1.0.0', contents: { skills: [{ name: 'tidy' }] }, runs: [], market: { sourceId: 'claude', entryId: 'kit', author: 'Ann' } },
    // Only the source says what this one is.
    { name: 'lsp', enabled: false, contents: { other: ['lsp-servers'] }, runs: [{ command: 'gopls' }] },
    { name: 'far', enabled: false, contents: { skills: [{ name: 'far' }] }, market: { version: other.slice(0, 7), revision: other } },
  ])
  expect(now.skills).toMatchObject([{ name: 'pdf', status: 'ready', market: { entryId: 'skills/pdf' } }])
  expect(now.mcpServers).toMatchObject([{ name: 'one', enabled: false, transport: { type: 'stdio', command: 'npx', args: ['-y', '@x/one@1.0.0'] } }])
  expect(statSync(join(root, 'added/skills/pdf/scripts/a.sh')).mode & 0o111).not.toBe(0)
  expect(await library.choose({}, () => true)).toEqual({ pluginIds: [], mcpServerIds: [] })
  expect(existsSync('/tmp/oa-market-ran')).toBe(false)
  for (const place of ['incoming', 'repositories']) expect(readdirSync(join(root, place))).toEqual([])
  // Asking again for what is there does nothing.
  market.add('claude', 'kit')
  expect((await told(state)).jobs).toEqual([])
})

it('takes a newer version that does the same at once, and shows one that runs more first', { timeout: GIT_MS }, async () => {
  const shop = await openShop()
  const files = plugins()
  shop.repository('claude', files)
  const { market, state, added } = await openMarket(shop, [['claude', 'git/claude', 'plugin']])
  market.add('claude', 'kit')
  await settled(state)
  const { id } = (await added()).plugins[0]!
  const renamed = { ...files, 'plugins/kit/skills/tidy/SKILL.md': skillText('tidy').replace('Do it', 'Do it well') }
  // Something else of the repository changed: nothing is newer.
  shop.repository('claude', { ...files, 'README.md': 'y' })
  await market.check(true)
  expect((await told(state)).news).toEqual([])
  shop.repository('claude', renamed)
  await market.check(true)
  expect((await told(state)).news).toEqual([{ id, version: '1.0.0' }])
  market.update(id, undefined)
  await settled(state)
  expect((await told(state)).news).toEqual([])
  shop.repository('claude', { ...renamed, 'plugins/kit/hooks/hooks.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command: './x.sh' }] }] } } })
  await market.check(true)
  market.update(id, undefined)
  await vi.waitFor(() => { expect(state.current.news).toMatchObject([{ id, newer: { runs: [{ kind: 'hook', command: './x.sh' }] } }]) })
  expect((await added()).plugins[0]?.runs).toEqual([])
  market.update(id, (await told(state)).news[0]?.newer?.fingerprint)
  await settled(state)
  expect((await added()).plugins).toMatchObject([{ id, runs: [{ command: './x.sh' }], enabled: false }])
  expect((await told(state)).news).toEqual([])
  // The source gave it another name, then took it back.
  const list = (name: string, renames: object) => ({ ...renamed, '.claude-plugin/marketplace.json': { renames, plugins: [{ name, source: './plugins/kit' }] } })
  shop.repository('claude', list('kit-two', { kit: 'kit-two' }))
  await market.check(true)
  expect((await told(state)).news).toMatchObject([{ id, version: '1.0.0' }])
  shop.repository('claude', list('other', { 'kit': 'kit-two', 'kit-two': null }))
  await market.check(true)
  expect((await told(state)).news).toEqual([{ id, isGone: true }])
})

it('asks a registry again for what came from it', async () => {
  const shop = await openShop()
  shop.servers = [registryEntry('io.x/one')]
  const { market, state, added } = await openMarket(shop, [['registry', 'registry', 'mcp']])
  await market.servers('registry', 'one', undefined, never)
  market.add('registry', 'io.x/one')
  await settled(state)
  const id: AddedId = (await added()).mcpServers[0]!.id
  shop.servers = [registryEntry('io.x/one', { version: '1.1.0', packages: [{ registryType: 'npm', identifier: '@x/one', version: '1.1.0', transport: { type: 'stdio' } }] })]
  await market.check(true)
  expect((await told(state)).news).toEqual([{ id, version: '1.1.0' }])
  market.update(id, undefined)
  await settled(state)
  expect((await added()).mcpServers).toMatchObject([{ id, transport: { args: ['-y', '@x/one@1.1.0'] } }])
  expect((await told(state)).news).toEqual([])
  shop.servers = []
  await market.check(true)
  expect((await told(state)).news).toEqual([{ id, isGone: true }])
})

it('refuses what is too large, leads out of itself or has a name that is taken, and leaves nothing behind', { timeout: GIT_MS }, async () => {
  const shop = await openShop()
  // Bytes that do not get smaller on their way.
  const noise = execFileSync('openssl', ['rand', '-base64', String(3 * MEGABYTE)], { encoding: 'utf8', maxBuffer: 8 * MEGABYTE })
  shop.repository('claude', {
    '.claude-plugin/marketplace.json': { plugins: ['big', 'out', 'top', 'one', 'two'].map(name => ({ name, source: `./plugins/${name}` })) },
    'plugins/big/data': noise, 'plugins/out/skills/a/SKILL.md': skillText('a'), 'plugins/out/link': { link: '../../../../etc/passwd' },
    'plugins/top/skills/a/SKILL.md': skillText('a'), 'plugins/top/link': { link: '/etc/passwd' },
    'plugins/one/.claude-plugin/plugin.json': { name: 'same' }, 'plugins/two/.claude-plugin/plugin.json': { name: 'same' },
  })
  const { market, state, added, root } = await openMarket(shop, [['claude', 'git/claude', 'plugin']])
  for (const id of ['big', 'out', 'top', 'one', 'two']) market.add('claude', id)
  await settled(state)
  expect((await told(state)).jobs.map(({ id, failure }) => [id, failure])).toEqual([
    ['claude/big', 'too-large'], ['claude/out', 'unusable'], ['claude/top', 'unusable'], ['claude/two', 'name-taken'],
  ])
  expect((await added()).plugins.map(({ name }) => name)).toEqual(['same'])
  for (const place of ['incoming', 'repositories']) expect(readdirSync(join(root, place))).toEqual([])
  market.cancel('claude/big')
  expect((await told(state)).jobs).toHaveLength(3)
})

it('gives up a job that is asked to stop', async () => {
  const shop = await openShop()
  shop.repository('claude', plugins())
  const { market, state, added } = await openMarket(shop, [['claude', 'git/claude', 'plugin']])
  market.add('claude', 'kit')
  market.add('claude', 'lsp')
  market.cancel('claude/kit')
  market.cancel('claude/lsp')
  await vi.waitFor(() => { expect(state.current.jobs).toEqual([]) }, 10_000)
  expect((await added()).plugins).toEqual([])
  market.update('none' as PluginId, undefined)
  await vi.waitFor(() => { expect(state.current.jobs).toMatchObject([{ failure: 'not-found' }]) })
})
