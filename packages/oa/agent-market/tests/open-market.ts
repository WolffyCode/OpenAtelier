/** A market of its own for a test, over the made-up sources. */
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { ExtensionState } from '@openatelier/agent-contracts/extensions'
import { expect, onTestFinished, vi } from 'vitest'
import { memoryExtensions } from '../../agent-directory/tests/support/extensions.ts'
import { Catalog, untouched, type UsualSource } from '../src/host/catalog.ts'
import { Fetching } from '../src/host/fetching.ts'
import { Repositories } from '../src/host/git.ts'
import { AgentMarket } from '../src/host/market.ts'
import { Pictures } from '../src/host/pictures.ts'
import { SourceReader } from '../src/host/source-reader.ts'
import { SourceStore } from '../src/host/source-store.ts'
import type { AgentMarketState, MarketKind } from '../src/types.ts'
import { scratchFolder, skillText, type Shop } from './shop.ts'

/** A signal that never ends anything. */
export const never = new AbortController().signal
/** Bytes. */
export const MEGABYTE = 1024 * 1024

async function subprocesses() {
  const ctx = new Context()
  await ctx.plugin(LocalSubprocessRuntime)
  onTestFinished(async () => { await ctx.fiber.dispose() })
  return ctx.subprocess
}

/** @returns a market over sources of the shop, given as `[id, place, kind]`, once it has read them, or unread when nobody looks. */
export async function openMarket(
  shop: Shop, given: readonly (readonly [string, string, MarketKind])[], maxBytes = MEGABYTE, isLooking = true,
) {
  const root = scratchFolder()
  const library = memoryExtensions(join(root, 'added')).extensions
  const subprocess = await subprocesses()
  const usual: UsualSource[] = given.map(([id, place, kind]) => ({ id, name: { en: id.toUpperCase() }, url: `${shop.url}/${place}`, kinds: [kind] }))
  const problems: string[] = []
  const log = (message: string): void => { problems.push(message) }
  const start = async () => {
    const repositories = new Repositories(subprocess, join(root, 'repositories'), { maxBytes, stallTimeoutMs: 5000 })
    const pictures = new Pictures(join(root, 'pictures'), 5000)
    const fetching = new Fetching(repositories, join(root, 'incoming'))
    const store = await SourceStore.open(join(root, 'sources.json'), untouched(usual))
    const now = (): number => Date.now()
    const reader = new SourceReader({ repositories, pictures, stallTimeoutMs: 5000, now })
    const catalog = new Catalog({ store, usual, reader, root: join(root, 'listings'), changed: () => { market.sourcesChanged() }, log })
    await catalog.open()
    const market: AgentMarket = new AgentMarket({ catalog, store, reader, fetching, pictures, library, refreshMs: 60_000, now, log })
    const watching = market.watch()
    onTestFinished(async () => {
      market.close()
      await watching
    })
    const state = {} as { current: AgentMarketState }
    const following = (async () => {
      for await (const frame of market.follow(never)) state.current = frame.type === 'baseline' ? frame.value : { ...state.current, ...frame.value }
    })()
    void following
    // As the page does when it opens.
    if (isLooking) await market.check(false)
    await setImmediate()
    return { market, state }
  }
  const added = async (): Promise<ExtensionState> => {
    for await (const state of library.follow(never)) return state
    throw new Error('nothing')
  }
  return { ...await start(), start, root, library, added, problems }
}

/** Frames reach the reader a moment after what they tell of. @param state - what was read. @returns it once it is up to date. */
export async function told(state: { current: AgentMarketState }): Promise<AgentMarketState> {
  await setImmediate()
  return state.current
}

/** @param state - what is read. @returns once no job waits or runs. */
export async function settled(state: { current: AgentMarketState }): Promise<void> {
  await setImmediate()
  await vi.waitFor(() => { expect(state.current.jobs.filter(({ phase }) => phase !== 'failed')).toEqual([]) }, 10_000)
}

/** @param extra - fields of the marketplace file. @returns a repository with two plugins and some nobody may fetch. */
export const plugins = (extra: object = {}) => ({
  '.claude-plugin/marketplace.json': { name: 'm', plugins: [
    { name: 'kit', description: 'A kit', author: { name: 'Ann' }, source: './plugins/kit', version: '1.0.0' },
    { name: 'lsp', description: 'A language', source: './plugins/lsp', strict: false, lspServers: { go: { command: 'gopls' } } },
    { name: 'by-command', source: { source: 'command', command: 'touch /tmp/oa-market-ran' } },
    { name: 'outside', source: '../../etc' },
    { name: 'plain', source: { source: 'url', url: 'http://example.com/x.git' } },
    { name: 'elsewhere', source: { source: 'url', url: 'ext::sh -c touch% /tmp/oa-market-ran' } },
  ], ...extra },
  'plugins/kit/.claude-plugin/plugin.json': { name: 'kit', version: '1.0.0' },
  'plugins/kit/skills/tidy/SKILL.md': skillText('tidy'),
  'plugins/kit/scripts/run.sh': '#!/bin/sh\necho hi\n',
  'plugins/kit/package.json': { scripts: { preinstall: 'touch /tmp/oa-market-ran', postinstall: 'touch /tmp/oa-market-ran' } },
  'plugins/lsp/README.md': 'Go',
  'README.md': 'x',
})
