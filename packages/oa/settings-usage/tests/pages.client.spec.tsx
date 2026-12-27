// @vitest-environment jsdom
/** The pages as the user has them, over what the Host really counts: what follows the filter, how money is told, and what is saved. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import * as settingsModels from '@openatelier/settings-models/client/looks'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import * as settingsUsage from '../src/client/index.ts'
import { dayOf, Quarters } from '../src/host/calendar.ts'
import { type House, quarterMs, type Slot } from '../src/host/ledger.ts'
import { countUsage } from '../src/host/report.ts'
import { type HousePrices, type PriceSettings, totalOf, type UsageHouse, type UsageQuery, type UsageReport } from '../src/types.ts'

vi.mock('@openatelier/settings-usage/remote', () => ({ default: {} }))

const now = new Date(2026, 11, 24, 21, 50)
const today = dayOf(now)
const at = (daysAgo: number, hour = 9) => Math.floor(new Date(2026, 11, 24 - daysAgo, hour).getTime() / quarterMs)
const books = new Map<number, House>([
  [1, { cli: 'claude', house: 'api.deepseek.com', name: 'DeepSeek' }], [2, { cli: 'claude', house: 'glm.example', name: 'GLM' }],
  [3, { cli: 'codex', house: 'glm.example', name: 'GLM' }], [4, { cli: 'codex', house: 'codex/official', name: '' }],
  [5, { cli: 'codex', house: 'relay.example', name: 'Relay' }],
])
const looks: Record<string, UsageHouse> = {
  'api.deepseek.com': { name: 'DeepSeek', way: 'address', isFixed: true, icon: 'deepseek', place: 'api.deepseek.com', isSubscribed: false },
  'glm.example': { name: 'GLM', way: 'address', isFixed: false, place: 'glm.example', isSubscribed: true },
  'codex/official': { name: '', way: 'own', isFixed: true, icon: 'codex', place: '', isSubscribed: true },
  'relay.example': { name: 'Relay', way: 'address', isFixed: false, place: 'relay.example', isSubscribed: false },
}
const conversations: Record<string, string> = { a: '/work/shop', b: '/work/shop', c: '/work/notes' }
const slot = (session: string, house: number, modelId: string, tokens: number, more: Partial<Slot> = {}): Slot => ({
  quarter: at(0), session, house, modelId, calls: 1, input: tokens, cacheRead: 0, cacheWrite: 0, output: 0, cost: 1, unpriced: 0, ...more,
})
const usual: readonly Slot[] = [
  slot('a', 1, 'flash', 4_000_000), slot('b', 2, 'glm', 3_000_000), slot('c', 3, 'glm', 2_000_000), slot('c', 4, 'sol', 1_000_000),
  slot('a', 1, 'flash', 500_000, { quarter: at(3) }), slot('gone', 1, 'flash', 250_000, { quarter: at(40) }),
]
const total = (list: readonly Slot[]): string => String(list.reduce((sum, each) => sum + totalOf(each), 0))

interface Host { readonly slots: readonly Slot[]; readonly more?: Partial<UsageReport> }

function reportOf({ slots, more }: Host, query: UsageQuery): UsageReport {
  const counted = countUsage({
    slots, houses: books, quarters: new Quarters(), now: today * 24 + 21, folderOf: id => conversations[id] ?? '',
    isSubscribed: house => looks[house]?.isSubscribed === true, showsEstimate: more?.money?.showsEstimate ?? false,
    orders: { cli: ['claude', 'codex'], house: [], model: [] },
  }, query)
  return {
    ...counted, countedAt: Date.UTC(2026, 11, 24, 21, 48), levels: [1e7, 5e7, 1e8], money: { currency: 'CNY', rate: 7, showsEstimate: false },
    filling: null, gaps: [],
    names: {
      clis: {
        claude: { name: 'Claude', icon: 'claude' }, codex: { name: 'Codex', icon: 'codex' },
      },
      houses: looks, models: { flash: 'Flash', glm: 'GLM 5.4', sol: 'Sol', astra: 'Astra' },
      conversations: Object.fromEntries(Object.entries(conversations).map(([id, cwd]) => [id, { title: `Talk ${id}`, cwd, path: cwd }])),
      projects: {},
    }, ...more,
  }
}

const relay = (more: Partial<HousePrices> = {}): HousePrices => ({
  ...looks['relay.example']!, house: 'relay.example', clis: ['codex'], hasCheapHours: false, models: [{ model: 'astra', name: 'Astra' }], ...more,
})
const listed = { input: 0.3, cacheRead: 0.006, cacheWrite: 0, output: 1.2 }
const settings = (houses: readonly HousePrices[]): PriceSettings => ({
  money: { currency: 'CNY', rate: 7, showsEstimate: false }, houses, clis: { claude: { name: 'Claude' }, codex: { name: 'Codex', icon: 'codex' } },
})
const maker: HousePrices = {
  ...looks['api.deepseek.com']!, house: 'api.deepseek.com', clis: ['claude'], hasCheapHours: true, models: [{ model: 'flash', name: 'Flash', listed }],
}

/** Tells what it is given last, now and after each change. */
function told<Value>(first: Value) {
  let value = first
  const wakes = new Set<() => void>()
  return {
    tell: async (next: Value) => {
      value = next
      await act(async () => {
        wakes.forEach((wake) => { wake() })
        await Promise.resolve()
      })
    },
    follow: async function* <Answer>(answer: (value: Value) => Answer, signal: AbortSignal) {
      while (!signal.aborted) {
        const change = new Promise<void>((resolve) => {
          wakes.add(resolve)
          signal.addEventListener('abort', () => { resolve() })
        })
        yield answer(value)
        await change
      }
    },
  }
}

async function openPages(slots: readonly Slot[] = usual, more: Partial<UsageReport> = {}) {
  Element.prototype.scrollIntoView = vi.fn()
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots: slotService, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slotService.installLocale(locale)
  const host = told<Host>({ slots, more })
  const prices = told(settings([maker, relay()]))
  const done = (..._asked: unknown[]): Promise<unknown> => Promise.resolve({ ok: true, value: undefined })
  const asked = { setPrice: vi.fn(done), setSubscribed: vi.fn(done), setMoney: vi.fn(done), retry: vi.fn(done) }
  vi.spyOn(remote, '$mount').mockResolvedValue(() => Promise.resolve())
  remote.provideNamespaces({ oaUsage: {
    ...asked, follow: (_host: string, query: UsageQuery, signal: AbortSignal) => host.follow(state => reportOf(state, query), signal),
    followPrices: (_host: string, signal: AbortSignal) => prices.follow(state => state, signal),
  } })
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const isOpen = createSnapshotStore(true)
  const panel = { open: vi.fn(), close: vi.fn(), registerPage: () => () => {}, describeRows: () => () => {}, isOpen }
  const canvas = { open: vi.fn(() => Promise.resolve({ status: 'opened' })) }
  ctx.provide('pluginIcons', new PluginIconRegistry())
  ctx.provide('hosts', { local: 'host' } as never)
  ctx.provide('hostStatus', { local: { status: link, reconnect: () => {} }, of: () => undefined } as never)
  ctx.provide('settingsPanel', panel as never)
  ctx.provide('canvas', canvas as never)
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' } })
  await runtime.mount(settingsUsage)
  const show = (page: string): void => {
    runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: page })
  }
  return { ...asked, panel, canvas, link, isOpen, host, prices, show }
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(settingsModels, 'providerNameIn').mockImplementation((_locale, { way, name }) => way === 'own' ? 'Own account' : name)
})

const press = (name: string | RegExp): void => { fireEvent.click(screen.getByRole('button', { name })) }
const tab = (name: string): void => { fireEvent.click(screen.getByRole('tab', { name })) }
const shown = (): string | null | undefined => document.querySelector('section[data-total]')?.getAttribute('data-total')
const rowsOf = (table: string): string[] => [...document.querySelectorAll(`[data-table="${table}"] li`)].map(row => row.getAttribute('data-key') ?? '')
const row = (key: string): HTMLElement => document.querySelector<HTMLElement>(`li[data-key="${key}"]`)!
const option = (key: string): HTMLElement => document.querySelector<HTMLElement>(`[role="menuitemcheckbox"][data-key="${key}"]`)!

it('has everything on the page follow the filter, from the bar as from a row', async () => {
  const { show } = await openPages()
  show('usage')
  await waitFor(() => { expect(shown()).toBe(total(usual.slice(0, 5))) })
  expect(rowsOf('cli')).toEqual(['claude', 'codex'])
  press('CLI: All CLIs')
  fireEvent.click(option('codex'))
  await waitFor(() => { expect(shown()).toBe('3000000') })
  expect(screen.getByRole('button', { name: 'CLI: Codex' })).toBeTruthy()
  press('Clear')
  // One company however many CLIs use it: its row stands for it under each of them.
  tab('Provider')
  await waitFor(() => { expect(rowsOf('house')).toEqual(['glm.example', 'api.deepseek.com', 'codex/official']) })
  expect(row('codex/official').textContent).toContain('Codex: Own account')
  fireEvent.click(within(row('glm.example')).getByRole('button', { name: 'GLM' }))
  await waitFor(() => { expect(shown()).toBe('5000000') })
  expect(screen.getByRole('button', { name: 'Provider: Claude, Codex · GLM' })).toBeTruthy()
  press('Clear')
  await waitFor(() => { expect(shown()).toBe('10500000') })
})

it('counts a day pointed out alone, and goes back when it is pressed again', async () => {
  const { show } = await openPages()
  show('usage')
  const day = await screen.findByRole('gridcell', { name: /^December 21, Light/u })
  fireEvent.click(day)
  await waitFor(() => { expect(shown()).toBe('500000') })
  expect(screen.getByRole('button', { name: 'Time: December 21' })).toBeTruthy()
  fireEvent.click(day)
  await waitFor(() => { expect(shown()).toBe('10500000') })
  fireEvent.keyDown(document.querySelector('[data-day][tabindex="0"]')!, { key: 'ArrowLeft' })
  expect(document.activeElement?.getAttribute('aria-label')).toBe('December 17, Not used')
  fireEvent.click(document.activeElement!)
  await screen.findByText('December 17: not used')
  expect(screen.getByText('It was last used on December 24')).toBeTruthy()
  press('Show all time')
  await waitFor(() => { expect(shown()).toBe(total(usual)) })
})

it('keeps the time and what it goes by for the next time, and nothing else', async () => {
  const { show, isOpen } = await openPages()
  show('usage')
  await waitFor(() => { expect(shown()).toBeTruthy() })
  press('Time: Last 7 days')
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'All time' }))
  tab('Money')
  await waitFor(() => { expect(shown()).toBe(total(usual)) })
  tab('Provider')
  await waitFor(() => { expect(rowsOf('house')).toContain('api.deepseek.com') })
  fireEvent.click(within(row('api.deepseek.com')).getByRole('button', { name: 'DeepSeek' }))
  await waitFor(() => { expect(shown()).toBe('4750000') })
  act(() => { isOpen.set(false) })
  act(() => { isOpen.set(true) })
  await waitFor(() => { expect(shown()).toBe(total(usual)) })
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  expect([localStorage.getItem('oa.usage.range'), localStorage.getItem('oa.usage.measure')]).toEqual(['all', 'cost'])
})

it('says what is paid by use and what is on a subscription, and leads to a price that is missing', async () => {
  const unpriced = slot('b', 5, 'astra', 700_000, { cost: 0, unpriced: 700_000 })
  const { show, host, panel } = await openPages()
  show('usage')
  await screen.findByText('4.50M tokens are paid by use; 6.00M more are on subscriptions at no extra cost')
  expect(screen.getByText('¥ 14.00', { selector: 'section b' })).toBeTruthy()
  expect(row('codex').textContent).toContain('Nothing extraAll on subscriptions')
  await host.tell({ slots: [...usual, unpriced] })
  await screen.findByText(/^Relay has models without a price/u)
  expect(row('codex').textContent).toContain('Fill in the price81% is on subscriptions')
  press('Fill in')
  expect(panel.open).toHaveBeenLastCalledWith('usage.prices', 'relay.example')
  await host.tell({ slots: usual.slice(1, 4), more: { money: { currency: 'USD', rate: 7, showsEstimate: true } } })
  await screen.findByText('All on subscriptions, nothing extra to pay')
  expect(screen.getByText('Subscriptions would be $ 3.00 at list prices; that is not to pay')).toBeTruthy()
})

it('lists the first few of what uses the most, and opens a conversation that is looked at alone', async () => {
  const many = Array.from({ length: 7 }, (_, index) => slot(`gone${String(index)}`, 1, 'flash', 100, { quarter: at(1) }))
  const { show, canvas, panel } = await openPages([...usual, ...many])
  show('usage')
  await waitFor(() => { expect(rowsOf('conversations')).toEqual(['a', 'b', 'c', '']) })
  expect(row('').textContent).toContain('Deleted conversations')
  tab('Project')
  expect(rowsOf('projects')).toEqual(['/work/shop', '/work/notes', ''])
  tab('Conversation')
  fireEvent.click(within(row('a')).getByRole('button', { name: 'Talk a' }))
  await waitFor(() => { expect(shown()).toBe('4500000') })
  expect(document.querySelector('[data-table="conversations"]')).toBeNull()
  press('Open this conversation')
  expect(panel.close).toHaveBeenCalled()
  expect(canvas.open).toHaveBeenCalledWith(expect.objectContaining({ target: { target: { type: 'session', session: 'a' } } }), { userInitiated: true })
})

it('says what makes the numbers too low, and stays at what it had while the Host is away', async () => {
  const { show, host, link, retry } = await openPages(usual, {
    gaps: [{ cli: 'codex', kind: 'forbidden', since: Date.UTC(2026, 11, 23, 14, 20) }, { cli: 'claude', kind: 'unreadable', since: Date.UTC(2026, 11, 2) }],
  })
  show('usage')
  expect((await screen.findAllByRole('alert')).map(notice => notice.querySelector('b')?.textContent)).toEqual([
    'No usage of Codex could be read since yesterday at 02:20 PM. The numbers below are too low',
    'No usage of Claude could be read since December 2 at 12:00 AM. The numbers below are too low',
  ])
  press('Read again')
  expect(retry).toHaveBeenCalledWith('host', 'codex')
  await host.tell({ slots: usual, more: { filling: { done: 3, total: 4, reached: today - 52 } } })
  expect(screen.getByRole('status').textContent).toContain('back to November 2 so far')
  act(() => { link.set({ state: 'disconnected', since: 0 } as never) })
  expect(screen.getByText('The host is disconnected. These are the numbers from before')).toBeTruthy()
  expect(document.querySelector('[inert] section[data-total]')).toBeTruthy()
})

it('shows only the empty year before anything was used', async () => {
  const { show } = await openPages([])
  show('usage')
  await screen.findByText('Nothing used yet')
  expect(screen.getByText('A day lights up once something was used')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Time/u })).toBeNull()
})

const field = (name: string): HTMLInputElement => screen.getByRole('textbox', { name })
function fill(name: string, value: string): void {
  fireEvent.change(field(name), { target: { value } })
  fireEvent.blur(field(name))
}

it('keeps all four prices however fast they are filled in', async () => {
  const { show, setPrice, prices } = await openPages()
  show('usage.prices')
  await screen.findByText('Relay')
  const answers: ((answer: unknown) => void)[] = []
  setPrice.mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
  fill('Astra, New input', '8')
  fill('Astra, Cache read', '0,8')
  fill('Astra, Cache write', '10')
  fill('Astra, Output', '40')
  const whole = { input: 8, cacheRead: 0.8, cacheWrite: 10, output: 40 }
  expect(setPrice).toHaveBeenLastCalledWith('host', 'relay.example', 'astra', whole)
  // The Host tells an earlier one while the later ones are on their way.
  await prices.tell(settings([maker, relay({ models: [{ model: 'astra', name: 'Astra', own: { input: 8, cacheRead: null, cacheWrite: null, output: null } }] })]))
  expect(field('Astra, Output').value).toBe('40')
  await act(async () => {
    answers.forEach((answer) => { answer({ ok: true, value: undefined }) })
    await Promise.resolve()
  })
  await prices.tell(settings([maker, relay({ models: [{ model: 'astra', name: 'Astra', own: { ...whole, output: 41 } }] })]))
  expect(field('Astra, Output').value).toBe('41')
})

it('refuses what is no price, goes back to the listed one, and takes back what was not saved', async () => {
  const { show, setPrice, setSubscribed } = await openPages()
  show('usage.prices')
  await screen.findByText('Relay')
  fill('Flash, Output', '-1')
  expect(screen.getByRole('alert').textContent).toContain('Nothing was saved')
  expect([setPrice.mock.calls.length, field('Flash, Output').value]).toEqual([0, '1.2'])
  fill('Flash, Output', '1')
  expect(setPrice).toHaveBeenLastCalledWith('host', 'api.deepseek.com', 'flash', { ...listed, output: 1 })
  expect(screen.queryByRole('alert')).toBeNull()
  press('Back to the list price')
  expect(setPrice).toHaveBeenLastCalledWith('host', 'api.deepseek.com', 'flash', null)
  expect(field('Flash, Output').value).toBe('1.2')
  setSubscribed.mockResolvedValueOnce({ ok: false, error: { message: 'The disk is full' } })
  const card = document.querySelector<HTMLElement>('[data-house="relay.example"]')!
  fireEvent.click(within(card).getByRole('tab', { name: 'Subscription' }))
  expect(within(card).queryByRole('textbox')).toBeNull()
  await screen.findByText(/Not saved: The disk is full/u)
  expect(within(card).getAllByRole('textbox')).toHaveLength(4)
})
