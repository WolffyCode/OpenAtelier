import { setTimeout } from 'node:timers/promises'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { MarketKind } from '../src/types.ts'
import { never, openMarket, plugins, settled, told } from './open-market.ts'
import { GIT_MS, openShop, registryEntry, scratchFolder, skillText } from './shop.ts'

it('lists what sources of each kind have, and leaves out what cannot be fetched or used', { timeout: GIT_MS }, async () => {
  const shop = await openShop()
  const commit = shop.repository('claude', plugins())
  shop.repository('codex', {
    '.agents/plugins/marketplace.json': { plugins: [
      { name: 'air', source: { source: 'local', path: './plugins/air' }, policy: { installation: 'AVAILABLE' } },
      { name: 'account', source: { source: 'local', path: './plugins/account' }, policy: { installation: 'AVAILABLE' } },
      { name: 'withheld', source: { source: 'local', path: './plugins/air' }, policy: { installation: 'NOT_AVAILABLE' } },
    ] },
    'plugins/air/.codex-plugin/plugin.json': { name: 'air', version: '6.0.1', author: { name: 'Air' }, interface: { displayName: 'Air Table', shortDescription: 'Tables', logo: './logo.svg' } },
    'plugins/air/skills/air/SKILL.md': skillText('air'),
    'plugins/air/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'plugins/account/.codex-plugin/plugin.json': { name: 'account', apps: './.app.json' },
    'plugins/account/.app.json': { apps: {} },
  })
  shop.repository('skills', { 'skills/pdf/SKILL.md': skillText('pdf'), 'skills/docx/SKILL.md': skillText('docx'), 'template/SKILL.md': skillText('template') })
  shop.servers = [
    registryEntry('io.x/one'), registryEntry('io.x/gone', {}, 'deleted'),
    registryEntry('io.x/bundle', { packages: [{ registryType: 'mcpb', identifier: 'https://x/y.mcpb', transport: { type: 'stdio' } }] }),
    registryEntry('io.x/remote', { packages: [], remotes: [{ type: 'streamable-http', url: 'https://mcp.x.example/mcp', headers: [{ name: 'Authorization', isSecret: true, value: 'Bearer {key}' }] }] }),
  ]
  const { market, state, problems } = await openMarket(shop, [
    ['claude', 'git/claude', 'plugin'], ['codex', 'git/codex', 'plugin'], ['skills', 'git/skills', 'skill'], ['registry', 'registry', 'mcp'],
  ])
  expect(problems).toEqual([])
  expect((await told(state)).sources.map(({ id, count, state: how }) => [id, count, how])).toEqual([['claude', 2, 'fresh'], ['codex', 1, 'fresh'], ['skills', 2, 'fresh'], ['registry', undefined, 'fresh']])
  expect(market.items('claude')).toMatchObject([
    { id: 'kit', kind: 'plugin', title: 'kit', description: 'A kit', author: 'Ann', version: '1.0.0', hasIcon: false }, { id: 'lsp', version: commit.slice(0, 7) },
  ])
  expect(market.items('codex')).toMatchObject([{ id: 'air', title: 'Air Table', description: 'Tables', author: 'Air', version: '6.0.1', hasIcon: true }])
  expect(await market.picture('codex', 'air', never)).toMatch(/^data:image\/svg\+xml;base64,/u)
  expect(market.items('skills')).toMatchObject([{ id: 'skills/docx', title: 'docx', description: 'Does docx' }, { id: 'skills/pdf' }])
  const { items } = await market.servers('registry', '', undefined, never)
  expect(items).toMatchObject([
    { id: 'io.x/one', kind: 'mcp', title: 'one', server: { type: 'stdio', target: 'npx -y @x/one@1.0.0' } },
    { id: 'io.x/remote', server: { type: 'http', target: 'https://mcp.x.example/mcp' }, needs: [{ name: 'Authorization', isSecret: true, isRequired: true, template: 'Bearer {}' }] },
  ])
  // A repository still at its commit is not fetched again.
  const before = shop.requests.length
  await market.check(true)
  expect(shop.requests.slice(before).filter(request => request.includes('git-upload-pack') && request.startsWith('POST') && request.includes('claude')).length).toBeLessThanOrEqual(1)
  expect(existsSync('/tmp/oa-market-ran')).toBe(false)
})

it('asks no source for anything before the user looks', async () => {
  const shop = await openShop()
  shop.repository('claude', plugins())
  const { market, state } = await openMarket(shop, [['claude', 'git/claude', 'plugin']], undefined, false)
  await setTimeout(100)
  expect(shop.requests).toEqual([])
  expect(state.current.sources).toMatchObject([{ state: 'loading' }])
  await market.check(false)
  expect((await told(state)).sources).toMatchObject([{ state: 'fresh', count: 2 }])
})

it('keeps the last listing while a source is out of reach, also over a restart', async () => {
  const shop = await openShop()
  shop.repository('claude', plugins())
  shop.repository('skills', { 'skills/pdf/SKILL.md': skillText('pdf') })
  const opened = await openMarket(shop, [['claude', 'git/claude', 'plugin'], ['skills', 'git/skills', 'skill']])
  shop.isDown = true
  await opened.market.check(true)
  expect((await told(opened.state)).sources).toMatchObject([{ state: 'kept', failure: 'network', count: 2 }, { state: 'kept' }])
  opened.market.add('claude', 'kit')
  await vi.waitFor(() => { expect(opened.state.current.jobs).toMatchObject([{ id: 'claude/kit', phase: 'failed', failure: 'network' }]) }, 10_000)
  const { market, state } = await opened.start()
  expect(market.items('claude')).toHaveLength(2)
  expect((await told(state)).sources[0]?.count).toBe(2)
  shop.isDown = false
  opened.market.retry('claude/kit')
  await settled(opened.state)
  expect((await opened.added()).plugins).toMatchObject([{ name: 'kit' }])
})

it('adds, changes, orders, turns off and removes sources, and keeps none that has not what is wanted', { timeout: GIT_MS }, async () => {
  const shop = await openShop()
  shop.repository('claude', plugins())
  shop.repository('team', { ...plugins(), 'skills/pdf/SKILL.md': skillText('pdf') })
  shop.repository('empty', { 'index.html': '<p>' })
  shop.servers = [registryEntry('io.x/one')]
  const { market, state, start, added } = await openMarket(shop, [['claude', 'git/claude', 'plugin'], ['registry', 'registry', 'mcp']])
  const save = (place: string, kinds: readonly MarketKind[], more: object = {}) => market.saveSource({ url: place, kinds, name: '', ...more }, never)
  expect(await save('file:///etc', ['plugin'])).toEqual({ kind: 'bad-address' })
  expect(await save('http://example.com/x', ['plugin'])).toEqual({ kind: 'bad-address' })
  expect(await save('https://user:secret@example.com/x', ['plugin'])).toEqual({ kind: 'bad-address' })
  expect(await save(`${shop.url}/git/claude/`, ['plugin'])).toEqual({ kind: 'known' })
  expect(await save(`${shop.url}/git/nothing`, ['plugin'])).toEqual({ kind: 'unreadable', failure: 'not-found' })
  expect(await save(`${shop.url}/git/empty`, ['plugin'])).toEqual({ kind: 'unreadable', failure: 'unusable' })
  expect(await save(`${shop.url}/git/team`, ['skill', 'mcp', 'plugin'])).toEqual({ kind: 'lacks', missing: ['mcp'], found: ['plugin', 'skill'] })
  // Also where nothing of the wanted kind is looked for in the same way.
  expect(await save(`${shop.url}/git/team`, ['mcp'])).toEqual({ kind: 'lacks', missing: ['mcp'], found: ['plugin', 'skill'] })
  expect((await told(state)).sources).toHaveLength(2)
  // Only what is wanted of it is listed.
  expect(await save(`${shop.url}/git/team`, ['skill'])).toEqual({ kind: 'saved' })
  const team = (await told(state)).sources[2]!
  expect(team).toMatchObject({ name: 'team', kinds: ['skill'], count: 2, isOn: true })
  expect(market.items(team.id).every(({ kind }) => kind === 'skill')).toBe(true)
  market.add(team.id, 'skills/pdf')
  await settled(state)
  // A mirror in place of the application's own address, which stays known.
  expect(await save(`${shop.url}/git/team`, ['plugin'], { id: 'claude' })).toEqual({ kind: 'known' })
  shop.repository('mirror', plugins())
  expect(await save(`${shop.url}/git/mirror`, ['plugin'], { id: 'claude' })).toEqual({ kind: 'saved' })
  expect((await told(state)).sources[0]).toMatchObject({ url: `${shop.url}/git/mirror`, originalUrl: `${shop.url}/git/claude`, name: { en: 'CLAUDE' } })
  await market.orderSources([team.id, 'registry'])
  await market.turnSource('registry', false)
  await market.removeSource('claude')
  expect((await told(state)).sources.map(({ id, isOn }) => [id, isOn])).toEqual([[team.id, true], ['registry', false]])
  expect((await told(state)).removedSources).toEqual([{ id: 'claude', name: { en: 'CLAUDE' } }])
  const again = await start()
  expect((await told(again.state)).sources.map(({ id }) => id)).toEqual([team.id, 'registry'])
  await again.market.restoreSource('claude')
  expect((await told(again.state)).sources.at(-1)).toMatchObject({ id: 'claude', url: `${shop.url}/git/claude` })
  await again.market.removeSource(team.id)
  expect((await added()).skills).toMatchObject([{ name: 'pdf', status: 'ready' }])
})

it('goes by the user’s Git settings without running their hooks or turning the address into another', async () => {
  const shop = await openShop()
  shop.repository('skills', { 'skills/pdf/SKILL.md': skillText('pdf') })
  const home = scratchFolder()
  mkdirSync(join(home, 'hooks'))
  writeFileSync(join(home, 'hooks/reference-transaction'), `#!/bin/sh\ntouch ${home}/ran\n`)
  chmodSync(join(home, 'hooks/reference-transaction'), 0o755)
  writeFileSync(join(home, '.gitconfig'), `[core]\n\thooksPath = ${home}/hooks\n[url "ssh://git@nowhere.invalid/"]\n\tinsteadOf = ${shop.url}/git/\n`)
  vi.stubEnv('HOME', home)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const { market, state, added } = await openMarket(shop, [['skills', 'git/skills', 'skill']])
  market.add('skills', 'skills/pdf')
  await settled(state)
  expect((await added()).skills).toHaveLength(1)
  expect(existsSync(join(home, 'ran'))).toBe(false)
})
