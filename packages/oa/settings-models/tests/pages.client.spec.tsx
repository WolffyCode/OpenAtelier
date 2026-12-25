// @vitest-environment jsdom
/** The pages as the user has them: what they show of each CLI, what a press asks of the Host, and what is asked first. */
import { EditorView } from '@codemirror/view'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { AgentEntry, SupplierEntry } from '@openatelier/agent-contracts/public'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import * as settingsModels from '../src/client/index.ts'
import type {} from '../src/client/setup.ts'
import type { LaunchCheck, AddressCheck, CliSettings, ModelsSettings, OrganizationPlace, ProviderSettings, SaveResult } from '../src/types.ts'

vi.mock('@openatelier/settings-models/remote', () => ({ default: {} }))

const provider = (id: string, more: Partial<ProviderSettings> = {}): ProviderSettings => ({
  id, name: id, note: '', way: 'address', isOn: true, isFixed: false, address: `https://${id}.example.invalid/v1`, key: { isStored: true, preview: 'sk-1…9' },
  command: '', directory: '', variables: [], models: [{ id: 'big', name: 'Big', strengths: ['low', 'medium', 'high'], defaultStrength: 'high', contextWindow: 272_000 }], ...more,
})
const own = provider('official', { name: '', way: 'own', isOn: false, isFixed: true, address: '', key: { isStored: false }, models: [] })
const claude = (more: Partial<CliSettings> = {}): CliSettings => ({ id: 'claude-code', name: 'Claude', icon: 'claude', kind: 'claude', providers: [own, provider('relay'), provider('spare')], ...more })
const deepseek: CliSettings = {
  id: 'builtin:deepseek', name: 'DeepSeek', icon: 'deepseek', kind: 'deepseek',
  providers: [provider('deepseek-official', { name: 'DeepSeek', isFixed: true, key: { isStored: false }, models: [{ id: 'flash', name: 'Flash', strengths: ['off', 'low', 'high', 'max'] }] })],
}
const level = (id: string) => ({ id, label: id, description: '' })
const account: SupplierEntry = {
  id: 'official', label: 'Claude Code', official: true, status: 'ready', signIn: 'claude auth login',
  models: [{ id: 'opus', label: 'Opus', description: '', strengths: [level('low'), level('high')] }, { id: 'haiku', label: 'Haiku', description: '', strengths: [level('low')] }],
} as never
const agent = (more: Partial<AgentEntry> = {}): AgentEntry => ({
  hostId: 'host', id: 'claude-code', order: 0, label: 'Claude', availability: 'ready', login: 'authenticated', suppliers: [account], modes: [], defaults: {}, capabilities: [],
  inputs: { prompt: {}, mcp: {}, plugins: [] }, ...more,
} as never)

type Unfound = Exclude<OrganizationPlace['kind'], 'found'>
const isUnfound = (code: string): code is Unfound => ['unknown', 'revoked', 'outdated', 'unsure'].includes(code)

async function openPages(clis: readonly CliSettings[] = [deepseek, claude()], agents: readonly AgentEntry[] = [agent()]) {
  Element.prototype.scrollIntoView = vi.fn()
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const waiting: ModelsSettings[] = [{ clis }]
  let wake: (() => void) | undefined
  const tell = (next: readonly CliSettings[]): void => { act(() => { waiting.push({ clis: next }); wake?.() }) }
  const done = (..._asked: unknown[]) => Promise.resolve({ ok: true as const, value: undefined })
  const asked = {
    save: vi.fn((..._asked: unknown[]): Promise<{ ok: true; value: SaveResult }> => Promise.resolve({ ok: true, value: { kind: 'saved', id: 'x' } })),
    checkAddress: vi.fn((..._asked: unknown[]): Promise<{ ok: true; value: AddressCheck }> => Promise.resolve({ ok: true, value: { kind: 'reached', milliseconds: 7 } })),
    checkLaunch: vi.fn((..._asked: unknown[]): Promise<{ ok: true; value: LaunchCheck }> => Promise.resolve({ ok: true, value: { kind: 'runs', version: '2.1.360' } })),
    // The code says what comes of it.
    findOrganization: vi.fn(async (_host: string, _cli: string, code: string): Promise<{ ok: true; value: OrganizationPlace }> => ({
      ok: true, value: isUnfound(code) ? { kind: code } : { kind: 'found', directory: `~/kept/${code}` },
    })),
    listModels: vi.fn((..._asked: unknown[]) => Promise.resolve({ ok: true as const, value: { ids: ['glm-5.4', 'glm-new'] } })),
    removeProvider: vi.fn(done), order: vi.fn(done), turn: vi.fn(done), setDefault: vi.fn(done),
    turnCli: vi.fn(done), removeCli: vi.fn(done),
    removalOf: vi.fn((..._asked: unknown[]) => Promise.resolve({ ok: true as const, value: { running: 1, conversations: 23, tasks: 0 } })),
    savePlace: vi.fn((..._asked: unknown[]): Promise<{ ok: true; value: SaveResult }> => Promise.resolve({ ok: true, value: { kind: 'saved', id: 'x' } })),
  }
  vi.spyOn(remote, '$mount').mockResolvedValue(() => Promise.resolve())
  remote.provideNamespaces({ oaModels: {
    ...asked, follow: async function* (_host: string, signal: AbortSignal) {
      signal.addEventListener('abort', () => { wake?.() })
      while (!signal.aborted) {
        const next = waiting.shift()
        if (next === undefined) await new Promise<void>((resolve) => { wake = resolve })
        else yield next
      }
    },
  } })
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const pages = new Map<string, () => string>()
  let ask: ((leave: () => void) => void) | undefined
  const panel = {
    open: vi.fn(), close: vi.fn(), registerPage: ({ id, label }: { id: string; label: () => string }) => {
      pages.set(id, label)
      return () => { pages.delete(id) }
    },
    hold: (next: (leave: () => void) => void) => { ask = next; return () => { ask = undefined } },
  }
  const openTerminal = vi.fn(() => Promise.resolve())
  const refresh = vi.fn(() => Promise.resolve())
  ctx.provide('pluginIcons', new PluginIconRegistry())
  const told = createSnapshotStore(agents)
  ctx.provide('agentSessions', { agents: told, refresh } as never)
  ctx.provide('hosts', { local: 'host' } as never)
  ctx.provide('hostStatus', { local: { status: link, reconnect: () => {} }, of: () => undefined } as never)
  ctx.provide('settingsPanel', panel as never)
  ctx.provide('terminal', { open: openTerminal } as never)
  await runtime.declare({
    'oa.settings.page': { kind: 'keyed', scope: 'root' }, 'oa.settings.foot': { kind: 'keyed', scope: 'root' },
  })
  await runtime.mount(settingsModels)
  await waitFor(() => { expect(pages.size).toBeGreaterThan(0) })
  return {
    ...asked, ...panel, pages, link, tell,
    hear: (next: readonly AgentEntry[]) => { act(() => { told.set(next) }) },
    openTerminal, refresh, setup: ctx.cliSetup, leave: () => ask,
    show: (page: string) => {
      runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: page })
      if (page.split('.').length > 2) runtime.renderSlot('oa.settings.foot', {}, { entryKey: page })
    },
  }
}

const press = (name: string | RegExp, where: HTMLElement = document.body): void => { fireEvent.click(within(where).getByRole('button', { name })) }
const type = (label: string, value: string): void => { fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } }) }
const card = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-provider="${id}"]`)!

it('lists each CLI with how it does and what a new conversation starts on, and finds one by its name', async () => {
  const { show, open } = await openPages([deepseek, claude({ defaultProviderId: 'relay' })])
  show('models')
  const cards = [...document.querySelectorAll('[data-cli]')].map(element => element.textContent)
  expect(cards).toEqual(['DeepSeekNo keyNew conversations start onThe one used last1 providers', 'ClaudeReadyNew conversations start onrelayBig · high'])
  type('Find a CLI', 'cla')
  expect(document.querySelectorAll('[data-cli]')).toHaveLength(1)
  press('Claude')
  expect(open).toHaveBeenCalledWith('models.claude-code')
})

it('lists a page for each CLI and provider, and takes it away with the provider', async () => {
  const { pages, tell } = await openPages([claude()])
  expect([...pages].map(([id, label]) => [id, label()])).toEqual([
    ['models.add', 'Add CLI'], ['models.claude-code', 'Claude'], ['models.claude-code.new', 'Add provider'], ['models.claude-code.official', 'Own account'],
    ['models.claude-code.relay', 'relay'], ['models.claude-code.spare', 'spare'],
  ])
  tell([claude({ providers: [own, provider('relay', { name: 'Renamed' })] })])
  await waitFor(() => { expect([...pages.keys()]).not.toContain('models.claude-code.spare') })
  expect(pages.get('models.claude-code.relay')?.()).toBe('Renamed')
})

it('turns, orders, chooses and removes providers, showing each at once', async () => {
  const { show, turn, order, setDefault, removeProvider } = await openPages()
  show('models.claude-code')
  expect(card('relay').textContent).toContain('low → high272000')
  // The own account shows the models the CLI reports, and is not to be removed.
  expect(card('official').textContent).toContain('Opus')
  expect(within(card('official')).queryByRole('button', { name: 'Remove' })).toBeNull()
  press('Make default', card('relay'))
  expect(setDefault).toHaveBeenLastCalledWith('host', 'claude-code', 'relay')
  expect(card('relay').textContent).toContain('Default')
  fireEvent.click(within(card('relay')).getByRole('switch'))
  expect(turn).toHaveBeenCalledWith('host', 'claude-code', 'relay', false)
  // Turned off, it is not what new conversations start on any more.
  expect(card('relay').textContent).toContain('Not listed in conversations')
  fireEvent.keyDown(screen.getByRole('button', { name: 'Move “spare” with the arrow keys' }), { key: 'ArrowUp' })
  expect(order).toHaveBeenCalledWith('host', 'claude-code', ['official', 'spare', 'relay'])
  press('Remove', card('spare'))
  const box = screen.getByRole('alertdialog')
  expect(box.textContent).toContain('stored key is deleted')
  press('Cancel', box)
  expect(removeProvider).not.toHaveBeenCalled()
  press('Remove', card('spare'))
  press('Remove', screen.getByRole('alertdialog'))
  expect(removeProvider).toHaveBeenCalledWith('host', 'claude-code', 'spare')
  expect(document.querySelector('[data-provider="spare"]')).toBeNull()
})

it('puts a change back that was not stored, says why and tries it again', async () => {
  const { show, turn } = await openPages()
  turn.mockResolvedValueOnce({ ok: false, error: { message: 'disk full' } } as never)
  show('models.claude-code')
  fireEvent.click(within(card('relay')).getByRole('switch'))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('disk full') })
  expect(within(card('relay')).getByRole('switch').getAttribute('aria-checked')).toBe('true')
  press('Try again')
  expect(turn).toHaveBeenCalledTimes(2)
})

it('says what is wrong with a CLI or a provider, and leads to what mends it', async () => {
  const troubled = agent({ login: 'signed-out', suppliers: [{ ...account, problem: 'signed-out' }, { id: 'relay', label: '', official: false, status: 'unavailable', problem: 'misconfigured', models: [] } as never] })
  const { show, open, openTerminal, close } = await openPages([claude({ providers: [{ ...own, isOn: true }, provider('relay'), provider('spare', { key: { isStored: false } })] })], [troubled])
  show('models.claude-code')
  expect(card('relay').textContent).toContain('cannot be used, so it is skipped')
  expect(card('spare').textContent).toContain('No key')
  press('Fill it in', card('spare'))
  expect(open).toHaveBeenLastCalledWith('models.claude-code.spare')
  press('Sign in', card('official'))
  expect(close).toHaveBeenCalled()
  expect(openTerminal).toHaveBeenCalledWith({ prefill: 'claude auth login' })
})

it('adds a provider once everything is right, and tells which field is not', async () => {
  const { show, save, open } = await openPages()
  show('models.claude-code.new')
  press('Add')
  expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Give it a name', 'Fill in its address', 'Fill in its key', 'It needs at least one model'])
  expect(save).not.toHaveBeenCalled()
  type('Name', 'GLM')
  type('Address', 'https://glm.example.invalid')
  fireEvent.change(screen.getByLabelText('Key', { selector: 'input' }), { target: { value: 'k-1' } })
  press('Add model')
  type('Model id', 'glm-5.4')
  type('Context window', '1.05M')
  fireEvent.blur(screen.getByRole('textbox', { name: 'Context window' }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Context window' }).value).toBe('1050000')
  press('Levels of glm-5.4')
  fireEvent.click(screen.getByRole('checkbox', { name: 'max' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'low' }))
  fireEvent.click(screen.getAllByRole('button', { name: 'Use first' })[1]!)
  expect(screen.queryAllByRole('alert')).toEqual([])
  press('Add')
  expect(save).toHaveBeenCalledWith('host', 'claude-code', null, {
    name: 'GLM', note: '', way: 'address', address: 'https://glm.example.invalid', command: '', directory: '', variables: [], key: { kind: 'set', value: 'k-1' },
    models: [{ id: 'glm-5.4', name: '', strengths: ['low', 'max'], contextWindow: 1_050_000, defaultStrength: 'max' }],
  })
  await waitFor(() => { expect(open).toHaveBeenLastCalledWith('models.claude-code') })
})

it('keeps a stored key unless it is replaced or cleared, and never shows it', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.relay')
  expect(document.body.textContent).toContain('sk-1…9')
  type('Note', 'plan')
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ note: 'plan', key: { kind: 'keep' } })
})

it('deletes a stored key only once that is saved', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.relay')
  press('Clear')
  expect(document.body.textContent).toContain('Deleted once saved')
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ key: { kind: 'clear' } })
})

it('starts Claude by another command with the models of its own account', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.new')
  fireEvent.click(screen.getByRole('radio', { name: /Start Claude by another command/ }))
  type('Name', 'Work')
  type('Command', 'claude-work')
  press('Add')
  expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Begin with / or ~/ and write the whole path; close every quote', 'Fill in its settings folder'])
  type('Command', '/bin/claude-work --x')
  type('Settings folder', '~/.claude-work')
  press('Add one')
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Name' })[1]!, { target: { value: 'REGION' } })
  type('Value', 'east')
  press('Add')
  expect(save.mock.lastCall?.[3]).toMatchObject({
    way: 'command', command: '/bin/claude-work --x', directory: '~/.claude-work', variables: [{ name: 'REGION', value: 'east', isStored: false }], models: [{ id: 'opus' }, { id: 'haiku' }],
  })
})

it('takes in the models the CLI tells of only after the page was opened', async () => {
  const { show, hear } = await openPages([deepseek, claude()], [])
  show('models.claude-code.new')
  fireEvent.click(screen.getByRole('radio', { name: /Start Claude by another command/ }))
  type('Name', 'Work')
  const shownIds = () => screen.queryAllByRole<HTMLInputElement>('textbox', { name: 'Model id' }).map(box => box.value)
  expect(shownIds()).toEqual([])
  hear([agent()])
  expect(shownIds()).toEqual(['opus', 'haiku'])
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Work')
})

it('offers the models of the own account as the user checks them', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.official')
  expect(screen.getAllByRole('checkbox').map(box => box.getAttribute('aria-checked'))).toEqual(['true', 'true'])
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ way: 'own', models: [] })
})

it('offers only the checked models of the own account', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.official')
  fireEvent.click(screen.getByRole('checkbox', { name: 'List Opus in conversations' }))
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ models: [{ id: 'haiku', name: '' }] })
})

it('has one first level for the whole of DeepSeek’s own provider', async () => {
  const [first] = deepseek.providers
  const { show, save } = await openPages([{ ...deepseek, providers: [{ ...first!, key: { isStored: true }, models: [...first!.models, { id: 'pro', name: 'Pro', strengths: ['off', 'low', 'high', 'max'] }] }] }], [])
  show('models.builtin:deepseek.deepseek-official')
  press('Levels of Flash')
  expect(screen.queryAllByRole('checkbox')).toEqual([])
  fireEvent.click(screen.getAllByRole('button', { name: 'Use first' })[3]!)
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ models: [{ id: 'flash', defaultStrength: 'max' }, { id: 'pro', defaultStrength: 'max' }] })
})

it('copies a provider without its key, and asks before what is filled in is thrown away', async () => {
  const { show, open, leave } = await openPages()
  show('models.claude-code')
  press('Duplicate', card('relay'))
  expect(open).toHaveBeenLastCalledWith('models.claude-code.new')
  show('models.claude-code.new')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('relay copy')
  press('Add')
  expect(screen.getByRole('alert').textContent).toBe('Fill in its key')
  const go = vi.fn()
  act(() => { leave()?.(go) })
  press('Keep editing', screen.getByRole('alertdialog'))
  expect(go).not.toHaveBeenCalled()
  act(() => { leave()?.(go) })
  press('Leave', screen.getByRole('alertdialog'))
  expect(go).toHaveBeenCalledOnce()
})

it('fills a new provider in from an endpoint many use, and leaves the key to the user', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.new')
  fireEvent.click(screen.getByRole('radio', { name: 'Kimi' }))
  fireEvent.change(screen.getByLabelText('Key', { selector: 'input' }), { target: { value: 'k-1' } })
  press('Add')
  expect(save.mock.lastCall?.[3]).toMatchObject({
    name: 'Kimi', address: 'https://api.moonshot.cn/anthropic', key: { kind: 'set', value: 'k-1' }, models: [{ id: 'kimi-k3.1-pro', contextWindow: 1_048_576 }, { id: 'kimi-k3' }],
  })
})

it('tests the address alone, and forgets the answer once it is changed', async () => {
  const { show, checkAddress } = await openPages()
  show('models.claude-code.new')
  type('Address', 'https://ai.example')
  press('Test the address')
  expect(await screen.findByText('It answers, in 7 ms. Only the address was tested, not the key or a model')).toBeTruthy()
  expect(checkAddress).toHaveBeenCalledWith('host', 'claude-code', 'https://ai.example')
  type('Address', 'https://ai.example/v2')
  expect(screen.queryByText(/It answers/)).toBeNull()
})

it('gets the models of the endpoint, and fills in what is known of the one picked', async () => {
  const { show, listModels } = await openPages()
  show('models.claude-code.new')
  type('Address', 'https://ai.example')
  press('Get from the address')
  fireEvent.click(await screen.findByRole('button', { name: /^Pick a model for/ }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'glm-5.4' }))
  expect(listModels).toHaveBeenCalledWith('host', 'claude-code', null, { address: 'https://ai.example', key: { kind: 'keep' } })
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name in conversations' }).value).toBe('GLM 5.4')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Context window' }).value).toBe('1000000')
})

it('keeps the fallback model of Claude, which the first model stands in for', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.new')
  fireEvent.click(screen.getByRole('radio', { name: 'GLM' }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Fallback model' }).placeholder).toBe('Empty: the default, glm-5.4')
  type('Fallback model', 'glm-5.3-flash')
  fireEvent.change(screen.getByLabelText('Key', { selector: 'input' }), { target: { value: 'k-1' } })
  press('Add')
  expect(save.mock.lastCall?.[3]).toMatchObject({ fallbackModel: 'glm-5.3-flash' })
})

it('takes what is changed in the settings file into the fields above it, and saves nothing while a line of it is wrong', async () => {
  const { show, save } = await openPages()
  show('models.claude-code.relay')
  const editor = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
  const change = (from: string, to: string): void => {
    const at = editor.state.doc.toString().indexOf(from)
    act(() => { editor.dispatch({ changes: { from: at, to: at + from.length, insert: to } }) })
  }
  expect(editor.state.doc.toString()).toContain('"ANTHROPIC_AUTH_TOKEN": "sk-1…9"')
  change('https://relay.example.invalid/v1', 'https://moved.example.invalid')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Address' }).value).toBe('https://moved.example.invalid')
  type('Address', 'https://again.example.invalid')
  expect(editor.state.doc.toString()).toContain('https://again.example.invalid')
  change('{', '{\n  "webSearch": true,\n  "hooks": { "x": "Bearer abcdefghijkl" },')
  expect(screen.getByRole('alert').textContent).toContain('Line 3: x is a key and cannot be here')
  press('Save')
  expect(save).not.toHaveBeenCalled()
  change('Bearer abcdefghijkl', 'echo')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.body.textContent).toContain('Line 2: webSearch is not known to it and does nothing')
  press('Save')
  expect(save.mock.lastCall?.[3]).toMatchObject({ address: 'https://again.example.invalid', key: { kind: 'keep' }, more: '{"webSearch":true,"hooks":{"x":"echo"}}' })
})

const place = { command: '', proxy: '', directory: '', variables: [], found: '/bin/claude' }

it('turns a CLI off and on, dims it, and asks before it is removed, telling what that does', async () => {
  const { show, turnCli, removeCli, removalOf, open } = await openPages([deepseek, claude({ place: { ...place, proxy: 'http://127.0.0.1:7890' } })])
  show('models.claude-code')
  press('Turn Claude off')
  expect(turnCli).toHaveBeenLastCalledWith('host', 'claude-code', false)
  expect(document.querySelector('[data-state="off"]')).not.toBeNull()
  press('Turn Claude on')
  expect(turnCli).toHaveBeenLastCalledWith('host', 'claude-code', true)
  press('Remove Claude')
  expect(removalOf).toHaveBeenCalledWith('host', 'claude-code')
  const asked = await screen.findByRole('alertdialog', { name: 'Remove Claude?' })
  await within(asked).findByText(/Earlier conversations: 23/u)
  expect([...asked.querySelectorAll('li')].map(line => line.textContent)).toEqual([
    'Providers: Own account, relay, spare', 'Stored keys: relay, spare', 'What is filled in under “Location and proxy”',
    'Conversations running now: 1. They are stopped first',
    'Earlier conversations: 23. They can be read but not continued, until it is added again with a provider',
    'New conversations no longer list it and start on DeepSeek',
    'What was said in the conversations', 'The Claude on your computer, its sign-in and its settings',
  ])
  press('Only turn off', asked)
  expect(removeCli).not.toHaveBeenCalled()
  expect(turnCli).toHaveBeenLastCalledWith('host', 'claude-code', false)
  press('Remove Claude')
  press('Remove', await screen.findByRole('alertdialog'))
  expect(removeCli).toHaveBeenCalledWith('host', 'claude-code')
  expect(open).toHaveBeenLastCalledWith('models')
})

it('adds a removed CLI again, and lists the ones that cannot be added yet without a way to press them', async () => {
  const { show, turnCli, open } = await openPages([deepseek, claude({ standing: 'removed' })])
  show('models.add')
  expect([...document.querySelectorAll('h3')].map(title => title.textContent)).toEqual(['Can be added', 'Added', 'Not supported yet'])
  const unsupported = [...document.querySelectorAll('[data-unsupported]')]
  expect(unsupported).toHaveLength(45)
  expect(unsupported.some(entry => entry.querySelector('button, [tabindex]') !== null)).toBe(false)
  type('Find a CLI', 'gemini')
  expect(document.querySelectorAll('[data-unsupported]')).toHaveLength(1)
  type('Find a CLI', 'no such one')
  screen.getByText('“no such one” is not in the list')
  type('Find a CLI', '')
  press('Add Claude')
  expect(turnCli).toHaveBeenCalledWith('host', 'claude-code', true)
  expect(open).toHaveBeenLastCalledWith('models.claude-code')
})

it('goes to another command of a CLI from the page CLIs are added on', async () => {
  const { show, open } = await openPages()
  show('models.add')
  press('Claude')
  expect(open).toHaveBeenLastCalledWith('models.claude-code.new')
  show('models.claude-code.new')
  expect(screen.getByRole('radio', { name: /Start Claude by another command/u }).getAttribute('aria-checked')).toBe('true')
})

it('offers the CLIs to add while there is none', async () => {
  const { show, turnCli } = await openPages([{ ...deepseek, standing: 'removed' }, claude({ standing: 'removed' })])
  show('models')
  screen.getByText('No CLI yet')
  expect(screen.queryByRole('textbox')).toBeNull()
  press(/^Claude/u)
  expect(turnCli).toHaveBeenCalledWith('host', 'claude-code', true)
})

it('saves where a CLI is: only what is turned on, and says at the field what is wrong', async () => {
  const { show, savePlace, open } = await openPages([claude({ place })], [agent({ version: '2.1.360' })])
  show('models.claude-code.place')
  screen.getByText('Version 2.1.360')
  screen.getByText('/bin/claude')
  const turnOn = (name: string) => { fireEvent.click(screen.getByRole('switch', { name })) }
  turnOn('It needs a proxy')
  type('Proxy address', 'localhost')
  press('Save')
  expect(screen.getByRole('alert').textContent).toMatch(/has to begin with http/u)
  expect(savePlace).not.toHaveBeenCalled()
  type('Proxy address', 'http://127.0.0.1:7890')
  turnOn('It is installed somewhere else')
  type('Where it is', '/opt/claude')
  turnOn('It is installed somewhere else')
  savePlace.mockResolvedValueOnce({ ok: true, value: { kind: 'refused', issues: [{ field: 'proxy', fault: 'malformed' }] } })
  press('Save')
  await screen.findByRole('alert')
  type('Proxy address', 'http://127.0.0.1:7891')
  press('Save')
  await waitFor(() => { expect(open).toHaveBeenLastCalledWith('models.claude-code') })
  expect(savePlace).toHaveBeenLastCalledWith('host', 'claude-code', { command: '', proxy: 'http://127.0.0.1:7891', directory: '', variables: [] })
})

it('gets a CLI going from elsewhere: DeepSeek taken back asks for its key, another one is just there again', async () => {
  const { setup, turnCli, open } = await openPages([{ ...deepseek, standing: 'removed' }, claude({ standing: 'removed' })])
  act(() => { setup.add('claude-code') })
  expect(turnCli).toHaveBeenLastCalledWith('host', 'claude-code', true)
  expect(open).not.toHaveBeenCalled()
  act(() => { setup.add(deepseek.id) })
  expect(turnCli).toHaveBeenLastCalledWith('host', deepseek.id, true)
  expect(open).toHaveBeenLastCalledWith(`models.${deepseek.id}.deepseek-official`)
  act(() => { setup.showProvider('claude-code') })
  expect(open).toHaveBeenLastCalledWith('models.claude-code.new')
})

const reclaude = (...codes: string[]): CliSettings => ({
  id: 'reclaude', name: 'reclaude', icon: 'reclaude', kind: 'claude', place, providers: codes.map(code => provider(code, {
    way: 'organization', name: `Team ${code}`, organization: code, directory: `~/teams/${code}`, address: '', key: { isStored: false },
  })),
})
const launcher = agent({ id: 'reclaude' as never, label: 'reclaude', suppliers: [], reportedModels: account.models })

it('shows reclaude by its organizations, and leads to adding the first', async () => {
  const { show, open, tell } = await openPages([reclaude()], [launcher])
  show('models')
  expect(document.querySelector('[data-cli]')?.textContent).toBe('reclaudeNo organization addedNew conversations start onNo organization yetOpen it to add one')
  show('models.reclaude')
  expect(document.body.textContent).not.toContain('used last')
  press('Add an organization; its code is all it takes')
  expect(open).toHaveBeenLastCalledWith('models.reclaude.new')
  tell([reclaude('one')])
  await waitFor(() => { expect(card('one').textContent).toContain('Organization code one') })
  expect(within(card('one')).getByTitle('~/teams/one')).toBeTruthy()
  screen.getByRole('button', { name: 'Add another organization; its code is all it takes' })
  press('Remove', card('one'))
  expect(screen.getByRole('alertdialog').textContent).toContain('what is in its resource path stays')
})

it('adds an organization by its code: the folder follows it until the user names another', async () => {
  const { show, save, setup, open, findOrganization } = await openPages([reclaude()], [launcher])
  act(() => { setup.add('reclaude') })
  expect(open).toHaveBeenLastCalledWith('models.reclaude.new')
  show('models.reclaude.new')
  const valueOf = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name }).value
  press('Add')
  expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Fill in the organization code', 'Fill in the resource path'])
  type('Organization code', 'org-CO')
  screen.getByText('Looking for this organization…')
  type('Organization code', 'org-CODE')
  await waitFor(() => { expect(valueOf('Resource path')).toBe('~/kept/CODE') })
  // Asked once the typing paused, and not for what was typed on the way.
  expect(findOrganization.mock.calls).toEqual([['host', 'reclaude', 'CODE']])
  expect(screen.queryAllByRole('alert')).toEqual([])
  type('Resource path', '~/mine')
  screen.getByText('reclaude actually uses ~/kept/CODE; that is what is saved')
  type('Organization code', 'OTHER')
  await screen.findByText('reclaude actually uses ~/kept/OTHER; that is what is saved')
  expect(valueOf('Resource path')).toBe('~/mine')
  press('Back to the automatic one')
  expect(valueOf('Resource path')).toBe('~/kept/OTHER')
  expect(screen.queryByRole('button', { name: 'Back to the automatic one' })).toBeNull()
  // Sent before the folder is known, it waits for that.
  type('Organization code', 'LAST')
  expect(valueOf('Resource path')).toBe('')
  press('Add')
  await waitFor(() => { expect(save).toHaveBeenLastCalledWith('host', 'reclaude', null, expect.objectContaining({
    way: 'organization', name: 'Organization LAST', organization: 'LAST', directory: '~/kept/LAST',
    models: [expect.objectContaining({ id: 'opus' }), expect.objectContaining({ id: 'haiku' })],
  })) })
  await waitFor(() => { expect(open).toHaveBeenLastCalledWith('models.reclaude') })
  show('models.reclaude')
  expect(screen.getByRole('status').textContent).toBe('“Organization LAST” is added and can be chosen in conversations')
})

it('opens an organization with the folder reclaude has it in by now', async () => {
  const { show } = await openPages([reclaude('one')], [launcher])
  show('models.reclaude.one')
  const path = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Resource path' }).value
  expect(path()).toBe('~/teams/one')
  await waitFor(() => { expect(path()).toBe('~/kept/one') })
})

it('says why an organization has no folder, and leaves it to the user to fill one in', async () => {
  const { show, save } = await openPages([reclaude()], [launcher])
  show('models.reclaude.new')
  const said = [
    ['unknown', /has no such organization/u], ['revoked', /no longer use this organization/u], ['outdated', /too old/u], ['unsure', /Fill in the path yourself/u],
  ] as const
  for (const [code, words] of said) {
    type('Organization code', code)
    await screen.findByText(words)
  }
  type('Resource path', '~/mine')
  press('Add')
  await waitFor(() => { expect(save).toHaveBeenLastCalledWith('host', 'reclaude', null, expect.objectContaining({ organization: 'unsure', directory: '~/mine' })) })
})

it('sees whether a command starts, asks for what it needs first, and forgets the answer once something of it is changed', async () => {
  const { show, checkLaunch, openTerminal } = await openPages()
  show('models.claude-code.new')
  fireEvent.click(screen.getByRole('radio', { name: /Start Claude by another command/ }))
  press('See if it starts')
  // The name is not needed for that, and not asked for yet.
  expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Fill in its command', 'Fill in its settings folder'])
  expect(checkLaunch).not.toHaveBeenCalled()
  type('Command', '/bin/claude-work')
  type('Settings folder', '~/.claude-work')
  press('See if it starts')
  expect(checkLaunch).toHaveBeenLastCalledWith('host', 'claude-code', null, expect.objectContaining({ command: '/bin/claude-work', directory: '~/.claude-work' }))
  await screen.findByText('It starts: Claude 2.1.360, signed in')
  type('Name', 'Work')
  screen.getByText('It starts: Claude 2.1.360, signed in')
  type('Settings folder', '~/.claude-other')
  expect(screen.queryByText(/^It starts/u)).toBeNull()
  checkLaunch.mockResolvedValueOnce({ ok: true, value: { kind: 'signed-out', signIn: 'claude-work auth login' } })
  press('See if it starts')
  await screen.findByText('It starts, but nobody is signed in')
  press('Sign in')
  expect(openTerminal).toHaveBeenCalledWith({ prefill: 'claude-work auth login' })
  checkLaunch.mockResolvedValueOnce({ ok: true, value: { kind: 'refused', issues: [{ field: 'directory', fault: 'not-found' }] } })
  press('See if it starts')
  expect((await screen.findByRole('alert')).textContent).toMatch(/no such folder/u)
})

it('says for a moment what was done, and nothing of what was not', async () => {
  const { show, turnCli, turn } = await openPages([deepseek, claude({ defaultProviderId: 'relay' })])
  show('models.claude-code')
  press('Turn Claude off')
  expect(screen.getByRole('status').textContent).toContain('Claude is off')
  press('Turn Claude on')
  fireEvent.click(within(card('relay')).getByRole('switch'))
  expect(screen.getByRole('status').textContent).toContain('It was the default')
  press('Make default', card('spare'))
  expect(screen.getByRole('status').textContent).toBe('New conversations with Claude start on “spare”')
  turnCli.mockResolvedValueOnce({ ok: false, error: { message: 'disk full' } } as never)
  press('Turn Claude off')
  await screen.findByRole('alert')
  expect(screen.queryByText(/Claude is off/u)).toBeNull()
  expect(turn).toHaveBeenCalledTimes(1)
})

it('keeps at least one model of the own account', async () => {
  const { show } = await openPages()
  show('models.claude-code.official')
  const boxes = () => screen.getAllByRole('checkbox')
  fireEvent.click(boxes()[0]!)
  fireEvent.click(boxes()[1]!)
  expect(boxes().map(box => box.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  screen.getByText('Keep at least one')
})
