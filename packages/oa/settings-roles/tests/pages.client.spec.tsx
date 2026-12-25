// @vitest-environment jsdom
/** The pages of agent roles as the user has them: what they show, what a press asks of the Host, and what is asked first. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { AgentRole, RoleInput, RoleState } from '@openatelier/agent-contracts/roles'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { Thing } from '@openatelier/agent-market/client/contract'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import * as settingsRoles from '../src/client/index.ts'

const roleOf = (id: string, more: Partial<AgentRole> = {}): AgentRole => (
  { id, name: id, description: `About ${id}`, prompt: '', skillIds: [], mcpServerIds: [], pluginIds: [], ...more } as never
)
const general = roleOf('general', { name: { en: 'General', zh: '通用' }, picture: 'general', skillIds: ['pdf'] as never })
const thingOf = (kind: Thing['kind'], id: string, more: object = {}): Thing => ({
  key: id, kind, title: id, description: `What ${id} does`, version: '', hasIcon: false,
  added: { id, name: id, status: 'ready', keptIn: '/x', hasNewContent: false, missing: [], runs: [], allows: [], ...more },
} as never)
const THINGS = [
  thingOf('skill', 'docx'), thingOf('skill', 'pdf'),
  thingOf('mcp', 'github', { missing: [{ name: 'TOKEN', isSecret: true, isRequired: true }] }),
  thingOf('plugin', 'hookify', {
    runs: [{ kind: 'hook', name: 'Stop', command: 'python3 stop.py' }, { kind: 'mcp-server', name: 'web', command: 'https://example.com' }],
    reach: [{ agentId: 'codex', parts: [{ part: 'commands', support: 'unsupported' }] }, { agentId: 'deepseek', parts: [] }],
  }),
]
const agentOf = (id: string, label: string, plugins: readonly string[]): AgentEntry => ({
  id, label, inputs: { prompt: {}, mcp: { stdio: true }, plugins: ['mcp-servers', 'commands'].map(part => ({ part, support: plugins.includes(part) ? 'native' : 'unsupported' })) },
} as never)
const AGENTS = [agentOf('codex', 'Codex', ['mcp-servers']), agentOf('deepseek', 'DeepSeek', [])]

async function openPages(roles: readonly AgentRole[] = [general], things: readonly Thing[] = THINGS) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const waiting: RoleState[] = [{ roles, defaultRoleId: 'general' as never }]
  let wake: (() => void) | undefined
  const tell = (state: RoleState): void => { act(() => { waiting.push(state); wake?.() }) }
  const done = (..._asked: unknown[]) => Promise.resolve({ ok: true as const, value: undefined })
  type Saved = { ok: true; value: string } | { ok: false; error: { code: string; message: string } }
  const asked = {
    saveRole: vi.fn((_host: string, _input: RoleInput): Promise<Saved> => Promise.resolve({ ok: true, value: 'made' })),
    removeRole: vi.fn(done), setDefaultRole: vi.fn(done),
  }
  remote.provideNamespaces({ oaAgentRoles: {
    ...asked, follow: async function* (_host: string, signal: AbortSignal) {
      signal.addEventListener('abort', () => { wake?.() })
      while (!signal.aborted) {
        const next = waiting.shift()
        if (next === undefined) await new Promise<void>((resolve) => { wake = resolve })
        else yield next
      }
    },
  } })
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected' } as never)
  const added = createSnapshotStore<readonly Thing[] | undefined>(things)
  const market = { added, pictureOf: () => Promise.resolve(undefined), show: vi.fn() }
  const labels = new Map<string, () => string>()
  let holding: ((leave: () => void) => void) | undefined
  let page = 'agent-roles'
  const show = (id: string): void => {
    page = id
    runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: id })
    runtime.renderSlot('oa.settings.foot', {}, { entryKey: id })
  }
  const open = vi.fn((id: string): void => {
    const go = (): void => { holding = undefined; show(id) }
    if (holding === undefined || id === page) go()
    else holding(go)
  })
  ctx.provide('pluginIcons', new PluginIconRegistry())
  ctx.provide('agentMarket', market)
  ctx.provide('agentSessions', { agents: createSnapshotStore(AGENTS) } as never)
  ctx.provide('hosts', { local: 'host' } as never)
  ctx.provide('hostStatus', { local: { status: link } } as never)
  ctx.provide('settingsPanel', {
    open, hold: (ask: (leave: () => void) => void) => { holding = ask; return () => { if (holding === ask) holding = undefined } },
    registerPage: ({ id, label }: { id: string; label: () => string }) => { labels.set(id, label); return () => { labels.delete(id) } },
  } as never)
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' }, 'oa.settings.foot': { kind: 'keyed', scope: 'root' } })
  await runtime.mount(settingsRoles)
  await waitFor(() => { expect(labels.size).toBeGreaterThan(1) })
  show('agent-roles')
  await screen.findByText(/no CLI uses them yet/u)
  return { asked, tell, open, market, link, labels, page: () => page }
}

const press = (name: string | RegExp, where: HTMLElement = document.body): void => { fireEvent.click(within(where).getByRole('button', { name })) }
const type = (label: string, value: string): void => { fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } }) }
const card = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-oa-role="${id}"]`)!
const names = (): (string | null)[] => [...document.querySelectorAll('[data-oa-role] h4 button')].map(element => element.textContent)
const rows = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('[data-oa-role-thing]')].map(element => element.dataset.oaRoleThing)
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-oa-role-thing="${id}"]`)!
const tab = (name: RegExp): void => { fireEvent.click(screen.getByRole('tab', { name })) }

it('shows each role with what it carries, the default one first', async () => {
  const { tell, asked } = await openPages()
  expect(card('general').textContent).toContain('GeneralDefault')
  expect(card('general').textContent).toContain('Skillspdf')
  expect(within(card('general')).queryByRole('button', { name: 'Remove' })).toBeNull()
  tell({ roles: [general, roleOf('review', { mcpServerIds: ['github'] as never })], defaultRoleId: 'review' as never })
  await waitFor(() => { expect(names()).toEqual(['review', 'General']) })
  expect(card('review').textContent).toContain('1 need attention')
  press('Make default', card('general'))
  expect(asked.setDefaultRole).toHaveBeenCalledWith('host', 'general')
  await screen.findByText('“General” is the default now')
})

it('offers roles to begin with while there is one, and a search once there are many', async () => {
  const { tell, page } = await openPages()
  expect(screen.queryByRole('searchbox')).toBeNull()
  press('Code review')
  expect(page()).toBe('agent-roles.new')
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Code review')
  expect(screen.getByRole('textbox', { name: 'System prompt' })).toHaveProperty('value', expect.stringContaining('Read only'))
  press('Cancel')
  press('Leave without saving')
  expect(page()).toBe('agent-roles')
  tell({ roles: [general, ...['a1', 'a2', 'b1', 'b2', 'b3', 'b4'].map(id => roleOf(id))], defaultRoleId: 'general' as never })
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Find a role' }), { target: { value: 'a1' } })
  expect(names()).toEqual(['a1'])
  expect(screen.queryByRole('button', { name: 'Code review' })).toBeNull()
})

it('fills in a role over its four tabs and saves it whole', async () => {
  const { asked, page } = await openPages()
  press('Edit')
  expect(page()).toBe('agent-roles.general')
  type('Description', 'Everything')
  type('System prompt', 'Be brief.')
  tab(/^Skills/u)
  // What it carried as the page opened stays first, whatever is turned.
  expect(rows()).toEqual(['pdf', 'docx'])
  fireEvent.click(screen.getByRole('switch', { name: 'Include pdf' }))
  fireEvent.click(screen.getByRole('switch', { name: 'Include docx' }))
  expect(rows()).toEqual(['pdf', 'docx'])
  expect(screen.getByRole('tab', { name: /^Skills/u }).textContent).toBe('Skills1/2')
  press('Save')
  await waitFor(() => { expect(page()).toBe('agent-roles') })
  expect(asked.saveRole).toHaveBeenCalledWith('host', {
    id: 'general', name: 'General', description: 'Everything', prompt: 'Be brief.', picture: 'general', skillIds: ['docx'], mcpServerIds: [], pluginIds: [],
  })
  await screen.findByText('Saved')
})

it('says what a thing runs once it is turned on, who cannot use it, and what it still needs', async () => {
  const { market } = await openPages()
  press('Edit')
  tab(/^Plugins/u)
  expect(row('hookify').textContent).toContain('Codex cannot use it: it only has commands')
  // DeepSeek takes no plugins at all yet, which is not this one's doing.
  expect(row('hookify').textContent).not.toContain('DeepSeek')
  expect(row('hookify').textContent).toContain('What hookify does')
  fireEvent.click(screen.getByRole('switch', { name: 'Include hookify' }))
  expect(row('hookify').textContent).toContain('can read the model key: Stop: python3 stop.py')
  expect(row('hookify').textContent).not.toContain('more')
  tab(/^MCP/u)
  fireEvent.click(screen.getByRole('switch', { name: 'Include github' }))
  expect(row('github').textContent).toContain('Needs TOKEN first')
  expect(screen.getByRole('img', { name: 'Something needs attention' })).toBeTruthy()
  press('Fill in')
  expect(market.show).not.toHaveBeenCalled()
  press('Leave without saving')
  expect(market.show).toHaveBeenCalledWith('github')
})

it('stays when the name is missing or taken, also when the Host says so', async () => {
  const { asked, page } = await openPages([general, roleOf('review')])
  press('New role')
  press('Create')
  expect(screen.getByRole('alert').textContent).toBe('Give it a name')
  type('Name', 'mine')
  expect(screen.queryByRole('alert')).toBeNull()
  asked.saveRole.mockResolvedValueOnce({ ok: false, error: { code: 'oa/conflict', message: 'x' } })
  press('Create')
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('There is a role of that name already') })
  type('Name', 'other')
  asked.saveRole.mockResolvedValueOnce({ ok: false, error: { code: 'oa/storage', message: 'disk full' } })
  press('Create')
  await screen.findByText('Not saved: disk full')
  expect(page()).toBe('agent-roles.new')
})

it('asks before what was filled in is lost, and can save it on the way out', async () => {
  const { asked, open, page } = await openPages()
  press('Edit')
  type('Name', '')
  act(() => { open('agent-market') })
  press('Save and leave')
  // It cannot be saved like this, so the user stays.
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Give it a name') })
  type('Name', 'Mine')
  act(() => { open('agent-market') })
  press('Keep editing')
  expect(page()).toBe('agent-roles.general')
  act(() => { open('agent-market') })
  press('Save and leave')
  await waitFor(() => { expect(page()).toBe('agent-market') })
  expect(asked.saveRole).toHaveBeenCalledTimes(1)
})

it('copies a role under the next free name, and removes one after asking', async () => {
  const { asked, page, tell, labels } = await openPages([general, roleOf('review'), roleOf('review 2')])
  press('Duplicate', card('review'))
  expect(page()).toBe('agent-roles.new')
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'review 3')
  press('Cancel')
  press('Leave without saving')
  press('Remove', card('review'))
  press('Cancel', screen.getByRole('alertdialog'))
  expect(asked.removeRole).not.toHaveBeenCalled()
  press('Edit', card('review'))
  press('Remove this role')
  press('Remove', screen.getByRole('alertdialog'))
  expect(asked.removeRole).toHaveBeenCalledWith('host', 'review')
  expect(page()).toBe('agent-roles')
  tell({ roles: [general], defaultRoleId: 'general' as never })
  await waitFor(() => { expect([...labels.keys()]).toEqual(['agent-roles.new', 'agent-roles.general']) })
})

it('can only be read while the Host is away', async () => {
  const { link } = await openPages()
  act(() => { link.set({ state: 'disconnected' } as never) })
  expect(screen.getByText('The host is disconnected')).toBeTruthy()
  expect(card('general').closest('[inert]')).not.toBeNull()
})

it('leads to the market where nothing is installed', async () => {
  const { page } = await openPages([general], [])
  press('Edit')
  tab(/^MCP$/u)
  expect(screen.getByText('No MCP servers yet')).toBeTruthy()
  press('Agent market')
  expect(page()).toBe('agent-market')
})
