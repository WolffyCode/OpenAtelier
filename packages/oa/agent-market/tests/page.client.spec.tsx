// @vitest-environment jsdom
/** The page of the agent market as the user has it: what it lists, what a press asks of the Host, and what opens over it. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { ExtensionState, McpServerEntry, PluginEntry, PluginPart } from '@openatelier/agent-contracts/extensions'
import type { AgentEntry, AgentId } from '@openatelier/agent-contracts/public'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import * as agentMarket from '../src/client/index.ts'
import type { AgentMarketState, MarketItem, MarketSource, ServerPage, SourceResult } from '../src/types.ts'

vi.mock('@openatelier/agent-market/remote', () => ({ default: {} }))

const PLACES = { plugin: '/data/oa/plugins', skill: '/data/oa/skills', mcp: '/data/oa/contract/extensions.json' }

/** Everything watched counts as near what is seen. */
class NearObserver {
  constructor(private readonly report: IntersectionObserverCallback) {}
  observe(target: Element): void {
    queueMicrotask(() => { act(() => { this.report([{ target, isIntersecting: true } as never], this as never) }) })
  }
  disconnect(): void { /* Nothing is held. */ }
}

const sourceOf = (id: string, more: Partial<MarketSource> = {}): MarketSource => ({
  id, name: id, url: `https://example.com/${id}`, originalUrl: `https://example.com/${id}`, kinds: ['plugin'], isOn: true, state: 'fresh', readAt: 1, count: 1, edition: 1, ...more,
})
const itemOf = (sourceId: string, id: string, more: Partial<MarketItem> = {}): MarketItem => (
  { sourceId, id, kind: 'plugin', title: id, description: `About ${id}`, version: '1.0.0', hasIcon: false, ...more }
)
const parts: readonly PluginPart[] = ['skills', 'commands', 'agents', 'hooks', 'mcp-servers', 'lsp-servers', 'output-styles', 'programs']
const agentOf = (id: string, takes: readonly PluginPart[], mcp: AgentEntry['inputs']['mcp']): AgentEntry => ({
  hostId: 'host' as HostId, id: id as AgentId, order: 0, label: id, icon: id.toLowerCase(), availability: 'ready', login: 'unknown',
  suppliers: [], modes: [], defaults: {}, capabilities: [],
  inputs: {
    prompt: {}, mcp,
    plugins: parts.map(part => ({ part, support: takes.includes(part) ? 'native' : 'unsupported' })),
  },
})
const AGENTS = [agentOf('DeepSeek', [], {}), agentOf('Claude', parts, { stdio: true, http: true, sse: true }), agentOf('Codex', ['mcp-servers'], { stdio: true, http: true })]
const origin = (sourceId: string, entryId: string) => ({ sourceId, entryId, title: entryId, description: `About ${entryId}`, version: '1.0.0', revision: 'a' })
const contents = { skills: [], commands: [{ name: 'tidy', description: '' }], agents: [], hooks: [], mcpServers: [], other: [] }

function pluginOf(id: string, more: object = {}): PluginEntry {
  return {
    id, name: id, directory: `${PLACES.plugin}/${id}/f/${id}`, enabled: false, status: 'ready', description: '', market: origin('shop', id), contents, runs: [],
    reach: AGENTS.map(agent => ({ agentId: agent.id, parts: [{ part: 'commands', support: agent.id === 'Claude' ? 'native' : 'unsupported' }] })), ...more,
  } as never
}
const serverOf = (id: string, more: object = {}): McpServerEntry => (
  { id, name: id, enabled: false, transport: { type: 'stdio', command: 'npx', args: [id], variables: [] }, ...more } as never
)

function streamOf<Value>(first: Value) {
  const waiting: Value[] = [first]
  let wake: (() => void) | undefined
  return {
    send: (value: Value): void => {
      waiting.push(value)
      wake?.()
    },
    follow: async function* (signal: AbortSignal): AsyncIterable<Value> {
      signal.addEventListener('abort', () => { wake?.() })
      while (!signal.aborted) {
        const next = waiting.shift()
        if (next === undefined) await new Promise<void>((resolve) => { wake = resolve })
        else yield next
      }
    },
  }
}

interface Given {
  readonly state?: Partial<AgentMarketState>
  readonly items?: Readonly<Record<string, readonly MarketItem[]>>
  readonly added?: Partial<ExtensionState>
  readonly page?: string
}

async function openPage({ state, items = {}, added, page = SETTINGS_PAGES.agentMarket }: Given) {
  vi.stubGlobal('IntersectionObserver', NearObserver)
  onTestFinished(() => { vi.unstubAllGlobals() })
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const market = streamOf({ type: 'baseline', value: { sources: [], removedSources: [], isChecking: false, jobs: [], news: [], ...state } } as never)
  const kept = (more: Partial<ExtensionState> = {}): ExtensionState => ({ plugins: [], skills: [], mcpServers: [], places: PLACES, instructions: '', ...more })
  const library = streamOf(kept(added))
  const answer = <Value,>(value: Value) => Promise.resolve({ ok: true as const, value })
  const done = () => answer(undefined)
  const asked = {
    check: vi.fn(done), add: vi.fn(done), update: vi.fn(done), retry: vi.fn(done), cancel: vi.fn(done),
    removeSource: vi.fn(done), restoreSource: vi.fn(done),
    turnSource: vi.fn(done), orderSources: vi.fn(done),
    saveSource: vi.fn((..._asked: unknown[]) => answer<SourceResult>({ kind: 'saved' })),
    servers: vi.fn((_host: string, _source: string, _search: string, _from: string | null) => answer<ServerPage>({ items: [] })),
    picture: vi.fn(() => answer(null)),
  }
  const libraryAsked = {
    inspectPlugin: vi.fn(), addPlugin: vi.fn(done), removePlugin: vi.fn(done),
    inspectSkill: vi.fn(), addSkill: vi.fn(done), removeSkill: vi.fn(done),
    saveMcpServer: vi.fn((..._asked: unknown[]): Promise<object> => done()), fillMcpServer: vi.fn(done), removeMcpServer: vi.fn(done),
  }
  vi.spyOn(remote, '$mount').mockResolvedValue(() => Promise.resolve())
  remote.provideNamespaces({
    oaAgentMarket: {
      ...asked, follow: (_host: string, signal: AbortSignal) => market.follow(signal),
      items: (_host: string, id: string) => answer(items[id] ?? []),
    },
    oaAgentExtensions: { ...libraryAsked, follow: (_host: string, signal: AbortSignal) => library.follow(signal) },
  })
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const markPage = vi.fn((_pageId: string, _label: () => string, _count?: unknown) => () => {})
  const open = vi.fn()
  const pick = vi.fn(() => Promise.resolve({ paths: ['/work/kit'] }))
  ctx.provide('pluginIcons', new PluginIconRegistry())
  ctx.provide('agentSessions', { agents: createSnapshotStore(AGENTS) } as never)
  ctx.provide('hosts', { local: 'host' } as never)
  ctx.provide('hostStatus', { local: { status: link, reconnect: () => {} }, of: () => undefined } as never)
  ctx.provide('settingsPanel', { open, markPage, describeRows: () => () => {} } as never)
  ctx.provide('filePicker', { pick } as never)
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' } })
  await runtime.mount(agentMarket)
  runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: page })
  await waitFor(() => { expect(document.querySelector('[aria-hidden="true"] > div')).toBeNull() })
  return {
    ...asked, ...libraryAsked, link, markPage, open, pick,
    tell: (value: Partial<AgentMarketState>) => { market.send({ type: 'change', value } as never) }, keep: (more: Partial<ExtensionState>) => { library.send(kept(more)) },
  }
}

const listed = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('[data-oa-market-thing]')].map(element => element.dataset.oaMarketThing)
function card(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-oa-market-thing="${key}"]`)
  if (found === null) throw new TypeError(`There is no card of ${key}: ${listed().join(' ')}`)
  return found
}
const press = (name: string | RegExp, where: HTMLElement = document.body): void => { fireEvent.click(within(where).getByRole('button', { name })) }
const pickChip = (name: string): void => { fireEvent.click(screen.getByRole('radio', { name })) }

const SHOP = {
  state: { sources: [sourceOf('shop', { count: 2 }), sourceOf('skills', { kinds: ['skill'] }), sourceOf('registry', { kinds: ['mcp'] })] },
  items: {
    shop: [itemOf('shop', 'kit'), itemOf('shop', 'lsp')], skills: [itemOf('skills', 'pdf', { kind: 'skill' })],
    registry: [itemOf('registry', 'io.x/one', { kind: 'mcp', title: 'one', server: { type: 'stdio', target: 'npx one' }, needs: [{ name: 'KEY', isSecret: true, isRequired: true }] })],
  },
} satisfies Given

it('fetches a thing only after its box was seen, and says nothing of a plugin nobody has looked into', async () => {
  const { add, tell, keep } = await openPage(SHOP)
  expect(listed()).toEqual(['shop/kit', 'shop/lsp', 'skills/pdf', 'registry/io.x/one'])
  // Which agents can use it: not known of a plugin, none for a skill yet, two for a server.
  expect(within(card('shop/kit')).queryAllByRole('img')).toEqual([])
  expect(within(card('skills/pdf')).queryAllByRole('img')).toEqual([])
  expect(within(card('registry/io.x/one')).getAllByRole('img').map(mark => mark.getAttribute('aria-label'))).toEqual(['Claude', 'Codex'])
  press('Add kit')
  expect(add).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: 'kit' })
  expect(dialog.textContent).toContain('Nothing is run')
  expect(dialog.textContent).toContain('DeepSeekNot connected yet')
  expect(dialog.textContent).toContain('ClaudeCan use everything')
  expect(dialog.textContent).toContain('CodexOnly uses its MCP servers')
  press('Add', dialog)
  expect(add).toHaveBeenCalledExactlyOnceWith('host', 'shop', 'kit')
  tell({ jobs: [{ id: 'shop/kit', kind: 'add', phase: 'downloading', percent: 40, canCancel: true }] })
  await waitFor(() => { expect(card('shop/kit').textContent).toContain('40%') })
  // Once it is there the box tells what it has inside.
  keep({ plugins: [pluginOf('kit')] })
  tell({ jobs: [], lastDone: { sequence: 1, kind: 'add', id: 'kit' as never, title: 'kit' } })
  await waitFor(() => { expect(dialog.textContent).toContain('Commands (1): /tidy') })
  expect(dialog.textContent).toContain('CodexIt only has Commands')
  expect(card('shop/kit').textContent).toContain('Installed')
  expect(document.body.textContent).toContain('“kit” was fetched')
})

it('narrows by source and by type, and greys out what a source does not have', async () => {
  await openPage(SHOP)
  pickChip('shop')
  expect(listed()).toEqual(['shop/kit', 'shop/lsp'])
  expect(screen.getByRole<HTMLButtonElement>('radio', { name: 'MCP' }).disabled).toBe(true)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'about l' } })
  expect(listed()).toEqual(['shop/lsp'])
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  pickChip('skills')
  expect(listed()).toEqual(['skills/pdf'])
})

it('asks a registry as the user searches, keeps what it finds and goes on at the end of the list', async () => {
  const { servers } = await openPage(SHOP)
  const found = (id: string): MarketItem => itemOf('registry', id, { kind: 'mcp', title: id })
  servers.mockImplementation((_host, _source, _search, from) => Promise.resolve({ ok: true, value: from === null ? { items: [found('figma-a')], next: 'p2' } : { items: [found('figma-b')] } }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'figma' } })
  expect(document.body.textContent).toContain('Still searching')
  await waitFor(() => { expect(listed()).toEqual(['registry/figma-a', 'registry/figma-b']) })
  expect(servers.mock.calls.map(([, source, search, from]) => [source, search, from])).toEqual([['registry', 'figma', null], ['registry', 'figma', 'p2']])
  press('Add figma-b')
  expect(screen.getByRole('dialog', { name: 'figma-b' })).toBeTruthy()
})

it('puts what needs the user first, and does the one thing there is to do', async () => {
  const { update, fillMcpServer, updateAllNames, markPage } = await (async () => {
    const page = await openPage({
      ...SHOP, page: SETTINGS_PAGES.agentMarketInstalled,
      state: { ...SHOP.state, news: [{ id: 'newer' as never, version: '1.1.0' }, { id: 'other' as never, version: '2.0.0', newer: { fingerprint: 'f', runs: [{ kind: 'hook', name: 'Stop', command: './new.sh' }], allows: [] } }] },
      added: {
        plugins: [pluginOf('fine', { enabled: true }), pluginOf('newer'), pluginOf('other'), pluginOf('lost', { status: 'missing' })],
        mcpServers: [serverOf('needy', { market: origin('registry', 'needy'), needs: [{ name: 'KEY', isSecret: true, isRequired: true }], missing: ['KEY'] }), serverOf('mine', { enabled: true })],
      },
    })
    return { ...page, updateAllNames: () => page.update.mock.calls.map(call => (call as unknown[])[1]) }
  })()
  expect(listed()).toEqual(['lost', 'needy', 'newer', 'other', 'fine', 'mine'])
  expect(markPage).toHaveBeenLastCalledWith(SETTINGS_PAGES.agentMarket, expect.any(Function), { value: 1, isBad: true })
  press('Fetch again', card('lost'))
  expect(update).toHaveBeenLastCalledWith('host', 'lost', null)
  update.mockClear()
  // Everything but the one that does something else.
  press('Update all 2')
  expect(updateAllNames()).toEqual(['newer'])
  expect(document.body.textContent).toContain('new version of “other”')
  press('See the new version', card('other'))
  const dialog = screen.getByRole('dialog', { name: 'other' })
  expect(dialog.textContent).toContain('Stop: ./new.sh')
  press('Update', dialog)
  expect(update).toHaveBeenLastCalledWith('host', 'other', 'f')
  press('Close', dialog.querySelector('footer')!)
  press('Fill in…', card('needy'))
  const box = screen.getByRole('dialog', { name: 'needy' })
  fireEvent.change(within(box).getByLabelText(/KEY/u), { target: { value: 'k-1' } })
  press('Save', box)
  expect(fillMcpServer).toHaveBeenCalledExactlyOnceWith('host', 'needy', { KEY: 'k-1' })
})

it('writes the whole path something is kept at, or goes to, and copies it', async () => {
  const writeText = vi.fn((_text: string) => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  onTestFinished(() => { Reflect.deleteProperty(navigator, 'clipboard') })
  const skill = { id: 'pdf', name: 'pdf', directory: `${PLACES.skill}/pdf`, status: 'ready', description: '', market: origin('skills', 'pdf'), runs: [] }
  const { inspectSkill } = await openPage({ ...SHOP, added: { plugins: [pluginOf('kit')], skills: [skill as never], mcpServers: [serverOf('one', { market: origin('registry', 'io.x/one') })] } })
  const placeIn = (title: string): string | null | undefined => {
    const dialog = screen.getByRole('dialog', { name: title })
    const place = within(dialog).getByRole('button', { name: 'Copy path' }).closest('dd')?.querySelector('code')?.textContent
    press('Close', dialog.querySelector('footer')!)
    return place
  }
  press('kit', card('shop/kit'))
  expect(placeIn('kit')).toBe('/data/oa/plugins/kit/f/kit')
  press('pdf', card('skills/pdf'))
  expect(placeIn('pdf')).toBe('/data/oa/skills/pdf')
  press('one', card('registry/io.x/one'))
  expect(placeIn('one')).toBe('/data/oa/contract/extensions.json')
  // Not there yet: the directory it goes to.
  press('lsp', card('shop/lsp'))
  const dialog = screen.getByRole('dialog', { name: 'lsp' })
  expect(dialog.textContent).toContain('Kept in/data/oa/plugins')
  press('Copy path', dialog)
  expect(writeText).toHaveBeenCalledExactlyOnceWith('/data/oa/plugins')
  expect(await screen.findByText('Path copied')).toBeTruthy()
  press('Cancel', dialog.querySelector('footer')!)
  inspectSkill.mockResolvedValue({ ok: true, value: { name: 'notes', description: '', path: '/work/notes', fingerprint: 'f', runs: [] } })
  press('Add')
  fireEvent.click(screen.getByRole('menuitem', { name: 'Import skills from this computer…' }))
  expect((await screen.findByRole('dialog', { name: 'notes' })).textContent).toContain('Kept in/data/oa/skills')
})

it('asks before removing, and says what goes', async () => {
  const { removePlugin } = await openPage({ ...SHOP, page: SETTINGS_PAGES.agentMarketInstalled, added: { plugins: [pluginOf('kit', { enabled: true })] } })
  press('Remove kit')
  const question = screen.getByRole('alertdialog')
  expect(question.textContent).toContain('The copy here is deleted')
  press('Cancel', question)
  expect(removePlugin).not.toHaveBeenCalled()
  press('Remove kit')
  press('Remove', screen.getByRole('alertdialog'))
  await waitFor(() => { expect(removePlugin).toHaveBeenCalledExactlyOnceWith('host', 'kit') })
})

it('copies a directory only after what is in it was seen, and says why one cannot be used', async () => {
  const { inspectPlugin, addPlugin, inspectSkill, open } = await openPage(SHOP)
  const choose = (name: string): void => {
    press('Add')
    fireEvent.click(screen.getByRole('menuitem', { name }))
  }
  inspectSkill.mockResolvedValueOnce({ ok: false, error: { code: 'oa/invalid', message: '', details: { reason: 'There is no SKILL.md in the directory' } } })
  choose('Import skills from this computer…')
  const refused = await screen.findByRole('dialog', { name: 'There is no usable skill in this folder' })
  expect(refused.textContent).toContain('There is no SKILL.md in the directory')
  press('Close', refused.querySelector('footer')!)
  const preview = { name: 'kit', description: 'A kit', path: '/work/kit', fingerprint: 'f', contents, runs: [{ kind: 'mcp-server', name: 'x', command: 'https://x.example' }], reach: [] }
  inspectPlugin.mockResolvedValue({ ok: true, value: preview })
  choose('Import a plugin from this computer…')
  const dialog = await screen.findByRole('dialog', { name: 'kit' })
  expect(dialog.textContent).toContain('Reaches once it is used')
  expect(addPlugin).not.toHaveBeenCalled()
  addPlugin.mockResolvedValueOnce({ ok: false, error: { code: 'oa/conflict', message: '', details: {} } } as never)
  press('Import', dialog)
  expect((await within(dialog).findByRole('alert')).textContent).toContain('There is a “kit” already')
  press('Import', dialog)
  await waitFor(() => { expect(open).toHaveBeenCalledExactlyOnceWith(SETTINGS_PAGES.agentMarketInstalled) })
  expect(addPlugin).toHaveBeenLastCalledWith('host', '/work/kit', 'f')
})

it('writes a server turned off, says what is wrong with it, and never shows a kept secret', async () => {
  const mine = serverOf('mine', { enabled: true, transport: { type: 'http', url: 'https://a.example', variables: [{ name: 'Authorization', secret: true }] } })
  const { saveMcpServer } = await openPage({ ...SHOP, page: SETTINGS_PAGES.agentMarketInstalled, added: { mcpServers: [mine] } })
  press('Add')
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add an MCP server…' }))
  const dialog = screen.getByRole('dialog', { name: 'Add an MCP server' })
  const write = (name: string, value: string): void => { fireEvent.change(within(dialog).getByRole('textbox', { name }), { target: { value } }) }
  const save = (): string | null => {
    fireEvent.submit(dialog.querySelector('form')!)
    return within(dialog).queryByRole('alert')?.textContent ?? null
  }
  expect(save()).toBe('Give it a name')
  write('Name', 'two words')
  expect(save()).toContain('Use letters')
  write('Name', 'paseo')
  expect(save()).toContain('uses this name itself')
  write('Name', 'docs')
  write('Address', 'ftp://x')
  expect(save()).toContain('begins with http')
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Local command' }))
  write('Command', 'npx')
  write('Arguments', '-y\n docs ')
  press('+ Add a variable', dialog)
  fireEvent.change(within(dialog).getAllByRole('textbox', { name: 'Name' })[1]!, { target: { value: 'KEY' } })
  fireEvent.change(within(dialog).getByLabelText('Value'), { target: { value: 'k-1' } })
  saveMcpServer.mockResolvedValueOnce({ ok: false, error: { code: 'oa/conflict', message: '', details: {} } })
  save()
  expect((await within(dialog).findByRole('alert')).textContent).toBe('There is one of that name already')
  save()
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(saveMcpServer).toHaveBeenLastCalledWith('host', {
    name: 'docs', enabled: false, transport: { type: 'stdio', command: 'npx', args: ['-y', 'docs'], variables: [{ name: 'KEY', secret: true, value: 'k-1' }] },
  })
  press('mine', card('mine'))
  press('Edit…', screen.getByRole('dialog', { name: 'mine' }))
  const editing = screen.getByRole('dialog', { name: 'Edit an MCP server' })
  expect(within(editing).getByPlaceholderText(/^Stored/u)).toMatchObject({ value: '' })
  press('Save', editing)
  await waitFor(() => { expect(saveMcpServer).toHaveBeenCalledTimes(3) })
  // One that is on stays on, and what is not written again stays as it is.
  expect(saveMcpServer.mock.lastCall?.[1]).toMatchObject({ id: 'mine', enabled: true, transport: { variables: [{ name: 'Authorization', secret: true }] } })
  expect(JSON.stringify(saveMcpServer.mock.lastCall)).not.toContain('value')
})

it('adds, changes, orders, turns off and removes sources', async () => {
  const { saveSource, orderSources, turnSource, removeSource, restoreSource, tell } = await openPage({ ...SHOP, state: { ...SHOP.state, removedSources: [{ id: 'old', name: 'Old one' }] } })
  press('Manage sources')
  const dialog = screen.getByRole('dialog')
  const rows = (): (string | undefined)[] => [...dialog.querySelectorAll<HTMLElement>('[data-oa-market-source]')].map(row => row.dataset.oaMarketSource)
  fireEvent.keyDown(within(dialog).getByRole('button', { name: /Move registry/u }), { key: 'ArrowUp' })
  expect(orderSources).toHaveBeenCalledExactlyOnceWith('host', ['shop', 'registry', 'skills'])
  expect(rows()).toEqual(['shop', 'registry', 'skills'])
  fireEvent.click(within(dialog).getByRole('switch', { name: 'skills' }))
  expect(turnSource).toHaveBeenCalledExactlyOnceWith('host', 'skills', false)
  press('Remove skills', dialog)
  expect(removeSource).toHaveBeenCalledExactlyOnceWith('host', 'skills')
  press('Old one', dialog)
  expect(restoreSource).toHaveBeenCalledExactlyOnceWith('host', 'old')
  press('Add a source', dialog)
  const alert = async (): Promise<string | null> => (await within(dialog).findByRole('alert')).textContent
  press('Add', dialog)
  expect(await alert()).toBe('Fill in the address')
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Address' }), { target: { value: 'acme/kit' } })
  press('Add', dialog)
  expect(await alert()).toBe('Choose what to fetch from here')
  for (const kind of [/^Skills/u, /^MCP/u]) fireEvent.click(within(dialog).getByRole('checkbox', { name: kind }))
  saveSource.mockResolvedValueOnce({ ok: true, value: { kind: 'lacks', missing: ['mcp'], found: ['skill', 'plugin'] } })
  press('Add', dialog)
  await waitFor(async () => { expect(await alert()).toBe('There is no MCP here, only Skills, Plugins') })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /^MCP/u }))
  press('Add', dialog)
  await waitFor(() => { expect(rows()).toHaveLength(3) })
  expect(saveSource.mock.lastCall?.[1]).toEqual({ url: 'acme/kit', kinds: ['skill'], name: '' })
  // A mirror in place of the application's own address, and back.
  tell({ sources: [sourceOf('shop', { url: 'https://mirror.example/x' })] })
  await waitFor(() => { expect(rows()).toEqual(['shop']) })
  press('Edit shop', dialog)
  press('Restore the original address', dialog)
  press('Save', dialog)
  await waitFor(() => { expect(saveSource.mock.lastCall?.[1]).toEqual({ id: 'shop', url: 'https://example.com/shop', kinds: ['plugin'], name: '' }) })
})

it('says when there is no connection, shows what was read before and offers nothing to fetch', async () => {
  const away = { state: 'kept', failure: 'network' } as const
  const { check, tell } = await openPage({ ...SHOP, state: { sources: [sourceOf('shop', away)] } })
  expect(screen.getByRole('alert').textContent).toContain('No connection')
  expect(within(card('shop/kit')).getByRole<HTMLButtonElement>('button', { name: 'Add kit' }).disabled).toBe(true)
  expect(check).toHaveBeenCalledExactlyOnceWith('host', false)
  press('Try again')
  expect(check).toHaveBeenLastCalledWith('host', true)
  // One of several: the others work.
  tell({ sources: [sourceOf('shop', away), sourceOf('skills', { kinds: ['skill'] })] })
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('It is out of reach') })
  expect(listed()).toContain('skills/pdf')
})

it('lets nothing be changed while the Host is away', async () => {
  const { link } = await openPage(SHOP)
  act(() => { link.set({ state: 'reconnecting', since: 0 } as never) })
  expect(card('shop/kit').closest('[inert]')).not.toBeNull()
})
