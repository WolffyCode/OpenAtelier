/** The pages as a window has them, with a Host that tells what a test has it tell. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { AgentRole, RoleInput, RoleState } from '@openatelier/agent-contracts/roles'
import type { Thing } from '@openatelier/agent-market/client/contract'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { ModelsSettings } from '@openatelier/settings-models/types'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import * as settingsRoles from '../../src/client/index.ts'
import type { PresetState } from '../../src/types.ts'

type Told = Pick<RoleState, 'roles' | 'defaultRoleId'>
type Saved = { ok: true; value: string } | { ok: false; error: { code: string; message: string } }

/** A stream of the Host, and having it tell something. */
function feed<Value>(first: Value) {
  const waiting: Value[] = [first]
  let wake: (() => void) | undefined
  const follow = async function* (_host: string, signal: AbortSignal): AsyncGenerator<Value> {
    signal.addEventListener('abort', () => { wake?.() })
    while (!signal.aborted) {
      const next = waiting.shift()
      if (next === undefined) await new Promise<void>((resolve) => { wake = resolve })
      else yield next
    }
  }
  return {
    tell: (value: Value): void => { act(() => { waiting.push(value); wake?.() }) },
    remote: { follow: (host: string, signal: AbortSignal) => follow(host, signal) },
  }
}

/** What is there as the window opens. */
export interface WindowOptions {
  readonly roles?: readonly AgentRole[]
  readonly things?: readonly Thing[]
  readonly agents?: readonly AgentEntry[]
  readonly presets?: PresetState
  readonly models?: ModelsSettings
  /** The page to open. */
  readonly page?: string
}

/** Open the settings on a page of roles or presets. */
export async function openWindow({ roles = [], things = [], agents = [], presets, models, page: first = 'agent-roles' }: WindowOptions) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const rolesFeed = feed<Told>({ roles, defaultRoleId: 'general' as never })
  const presetsFeed = feed<PresetState>(presets ?? { seats: [], directories: [], unassigned: [], placeOf: {} })
  const modelsFeed = feed<ModelsSettings>(models ?? { clis: [] })
  const done = (..._asked: unknown[]) => Promise.resolve({ ok: true as const, value: undefined })
  const asked = {
    saveRole: vi.fn((_host: string, _input: RoleInput): Promise<Saved> => Promise.resolve({ ok: true, value: 'made' })),
    removeRole: vi.fn(done), setDefaultRole: vi.fn(done), assignRole: vi.fn(done), followAgain: vi.fn(done), leaveOut: vi.fn(done),
    agree: vi.fn(done),
    addDirectory: vi.fn((_host: string, path: string) => Promise.resolve({ ok: true as const, value: path })),
  }
  const presetsOfDsh = ['standard', 'chat', 'ptc'].map(id => ({ id, isDefault: id === 'standard' }))
  const modes = { list: () => Promise.resolve({ ok: true as const, value: { presets: presetsOfDsh } }) }
  const settings = { update: vi.fn(done) }
  const look = vi.fn(done)
  remote.provideNamespaces({
    oaAgentRoles: { ...asked, ...rolesFeed.remote }, oaRolePresets: { ...presetsFeed.remote, look },
    oaModels: modelsFeed.remote, agentPresets: modes, settings,
  })
  vi.spyOn(remote, '$mount').mockResolvedValue(() => Promise.resolve())
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected' } as never)
  const added = createSnapshotStore<readonly Thing[] | undefined>(things)
  const market = { added, pictureOf: () => Promise.resolve(undefined), show: vi.fn() }
  const labels = new Map<string, () => string>()
  let holding: ((leave: () => void) => void) | undefined
  let page = first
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
  const commandTarget = createSnapshotStore<string | undefined>(undefined)
  const sessions = createSnapshotStore(new Map([['here', { cwd: '/work/shop/src' }]]))
  const pick = vi.fn(() => Promise.resolve({ paths: ['/work/new'] }))
  ctx.provide('pluginIcons', new PluginIconRegistry())
  ctx.provide('agentMarket', market)
  ctx.provide('agentSessions', { agents: createSnapshotStore(agents), sessions, profiles: { agents: createSnapshotStore(agents), take: () => undefined, access: async () => ({ profiles: [], accounts: [] }), rows: () => [] } } as never)
  Object.assign(ctx.uiSession.surfaces, { commandTarget })
  ctx.provide('filePicker', { pick } as never)
  ctx.provide('hosts', { local: 'host' } as never)
  ctx.provide('hostStatus', { local: { status: link } } as never)
  ctx.provide('settingsPanel', {
    open, hold: (ask: (leave: () => void) => void) => { holding = ask; return () => { if (holding === ask) holding = undefined } },
    registerPage: ({ id, label }: { id: string; label: () => string }) => { labels.set(id, label); return () => { labels.delete(id) } },
  } as never)
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' }, 'oa.settings.foot': { kind: 'keyed', scope: 'root' } })
  await runtime.mount(settingsRoles)
  await waitFor(() => { expect(labels.size).toBeGreaterThan(1) })
  show(first)
  if (first === 'agent-presets') await screen.findByRole('tab', { name: 'Default roles' })
  else await screen.findByText(/no CLI uses them yet/u)
  return {
    asked, look, settings, pick, open, market, link, labels, page: () => page,
    tell: rolesFeed.tell, tellPresets: presetsFeed.tell, tellModels: modelsFeed.tell,
    talkIn: (session: string | undefined): void => { act(() => { commandTarget.set(session) }) },
  }
}

/** Press a button. */
export function press(name: string | RegExp, where: HTMLElement = document.body): void {
  fireEvent.click(within(where).getByRole('button', { name }))
}

/** @param id - a role. @param more - what it says and carries. @returns the role as the Host keeps it. */
export function roleOf(id: string, more: Partial<AgentRole> = {}): AgentRole {
  return { id, name: id, description: `About ${id}`, prompt: '', skillIds: [], mcpServerIds: [], pluginIds: [], ...more } as never
}
