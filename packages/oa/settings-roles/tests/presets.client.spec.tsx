// @vitest-environment jsdom
/** The pages of agent presets as the user has them. Who begins with which role is the Host's answer; the pages only show it. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { ModelsSettings } from '@openatelier/settings-models/types'
import type { PresetState, RepositoryItem, ShownSeat } from '../src/types.ts'
import { openWindow, press, roleOf, type WindowOptions } from './support/window.client.tsx'

const ROLES = ['general', 'review', 'writing'].map(id => roleOf(id))

interface Set { readonly everywhere?: string; readonly here?: string }

/** A seat as the Host tells it: `here` is what is set in the place itself, `everywhere` what it would follow. */
function seatOf(key: string, { everywhere, here }: Set = {}): ShownSeat {
  const [cliId = '', providerId] = key.split('/')
  const seat = { cliId, ...providerId === undefined ? {} : { providerId } }
  const followed = everywhere === undefined
    ? { roleId: 'general', source: { kind: 'default' } }
    : { roleId: everywhere, source: { kind: 'set', seat: { cliId } } }
  const own = { roleId: here, source: { kind: 'set', seat } }
  return { ...seat, followed, choice: here === undefined ? followed : own, isOwn: here !== undefined } as never
}

const providersOf = (...names: string[]) => names.map(name => ({ id: name.toLowerCase(), name, way: 'address', isOn: true, isFixed: false }))
const cliOf = (id: string, name: string, kind: string, providers: readonly object[], more: object = {}) => (
  { id, name, icon: kind, kind, providers, ...more }
)
const MODELS = { clis: [
  cliOf('ds', 'DeepSeek', 'deepseek', []), cliOf('claude', 'Claude', 'claude', providersOf('Alpha', 'Beta', 'Gamma', 'Delta')),
  cliOf('codex', 'Codex', 'codex', [...providersOf('Relay'), { ...providersOf('Off')[0], isOn: false }]),
  cliOf('old', 'Old one', 'codex', [], { standing: 'off' }),
] } as object as ModelsSettings
const KEYS = ['ds', 'claude', 'claude/alpha', 'claude/beta', 'claude/gamma', 'claude/delta', 'codex', 'codex/relay', 'codex/off', 'old']
const seatsOf = (set: Readonly<Record<string, Set>> = {}): ShownSeat[] => KEYS.map(key => seatOf(key, set[key]))
const directoryOf = (path: string, set: Readonly<Record<string, Set>> = {}, items: readonly RepositoryItem[] = []) => (
  { path, shownPath: path, seats: seatsOf(set), items }
)
const stateOf = (seats: ShownSeat[], ...directories: ReturnType<typeof directoryOf>[]): PresetState => ({ seats, directories, unassigned: ['/docs/own'], placeOf: {} })

const openPresets = (options: WindowOptions = {}) => (
  openWindow({ roles: ROLES, models: MODELS, presets: stateOf(seatsOf()), page: 'agent-presets', ...options })
)
const card = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-oa-preset-card="${id}"]`)!
const cards = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('[data-oa-preset-card]')].map(({ dataset }) => dataset.oaPresetCard)
const seatRows = (where: ParentNode): (string | undefined)[] => [...where.querySelectorAll<HTMLElement>('[data-oa-seat]')].map(({ dataset }) => dataset.oaSeat)
const directories = (): (string | undefined)[] => (
  [...document.querySelectorAll<HTMLElement>('[data-oa-preset-directory]')].map(({ dataset }) => dataset.oaPresetDirectory)
)
const pick = (name: RegExp): void => { fireEvent.click(screen.getByRole('menuitemradio', { name })) }
const search = (label: string, value: string): void => { fireEvent.change(screen.getByRole('searchbox', { name: label }), { target: { value } }) }

it('shows who begins with which role and why, and changes it at once', async () => {
  const { asked } = await openPresets({ presets: stateOf(seatsOf({ 'claude': { here: 'review' }, 'claude/alpha': { everywhere: 'review' } })) })
  // One that is turned off is not listed, nor is a provider that is.
  expect(cards()).toEqual(['ds', 'claude', 'codex'])
  expect(seatRows(card('codex'))).toEqual(['codex/relay'])
  expect(within(card('claude')).getByRole('button', { name: 'Claude uses review: set by itself' })).toBeTruthy()
  press('Alpha of Claude uses review: Follows Claude', card('claude'))
  expect(screen.getByRole('menuitemradio', { name: /^Follow/u }).getAttribute('aria-checked')).toBe('true')
  pick(/^writing/u)
  expect(asked.assignRole).toHaveBeenLastCalledWith('host', null, { cliId: 'claude', providerId: 'alpha' }, 'writing')
  press('Follow again', card('claude'))
  expect(asked.assignRole).toHaveBeenLastCalledWith('host', null, { cliId: 'claude' }, null)
  press('Default role general')
  pick(/^review/u)
  expect(asked.setDefaultRole).toHaveBeenCalledWith('host', 'review')
})

it('shows three providers, those set first, and all of them in a box', async () => {
  const before = { 'claude/delta': { here: 'review' } }
  const { tellPresets, asked } = await openPresets({ presets: stateOf(seatsOf(before)) })
  expect(seatRows(card('claude'))).toEqual(['claude/delta', 'claude/alpha', 'claude/beta'])
  expect(card('claude').textContent).toContain('Set: 1, following: 3')
  press('All 4', card('claude'))
  const box = screen.getByRole('dialog', { name: 'Providers of Claude: 4' })
  expect(seatRows(box)).toEqual(['claude/alpha', 'claude/beta', 'claude/gamma', 'claude/delta'])
  press(/^Gamma of Claude uses/u, box)
  pick(/^writing/u)
  expect(asked.assignRole).toHaveBeenLastCalledWith('host', null, { cliId: 'claude', providerId: 'gamma' }, 'writing')
  tellPresets(stateOf(seatsOf({ ...before, 'claude/gamma': { here: 'writing' } })))
  await waitFor(() => { expect(box.textContent).toContain('writing') })
  // Nothing moves behind the box while it is open.
  expect(seatRows(card('claude'))).toEqual(['claude/delta', 'claude/alpha', 'claude/beta'])
  press('Close', box)
  expect(seatRows(card('claude'))).toEqual(['claude/gamma', 'claude/delta', 'claude/alpha'])
})

it('finds a CLI or a provider, and can leave only what is set', async () => {
  const { page } = await openPresets({ presets: stateOf(seatsOf({ 'claude/delta': { here: 'review' }, 'ds': { here: 'review' } })) })
  search('Find a CLI or provider', 'gam')
  expect(cards()).toEqual(['claude'])
  expect(seatRows(card('claude'))).toEqual(['claude/gamma'])
  expect(card('claude').textContent).toContain('3 more not listed')
  search('Find a CLI or provider', 'nobody')
  expect(screen.getByText('No CLI or provider called “nobody”')).toBeTruthy()
  search('Find a CLI or provider', '')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Only set ones 2' }))
  expect(cards()).toEqual(['ds', 'claude'])
  expect(seatRows(card('claude'))).toEqual(['claude/delta'])
  fireEvent.click(screen.getByRole('checkbox', { name: 'Only set ones 2' }))
  press('Add provider', card('codex'))
  expect(page()).toBe('models.codex')
})

it('sets the work mode of DeepSeek where DSH keeps it, and offers no mode DSH hides', async () => {
  const { settings } = await openPresets()
  fireEvent.click(await within(card('ds')).findByRole('button', { name: /^Work mode of DeepSeek/u }))
  expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('menuitemradio')[1]!)
  expect(settings.update).toHaveBeenCalledWith('agent-preset-registry', { selectedDefault: 'chat' }, undefined)
})

it('lists directories, the one of the current conversation first, then those something is set in', async () => {
  const presets = {
    ...stateOf(seatsOf(), directoryOf('/work/notes'), directoryOf('/work/blog', { claude: { here: 'writing' } }), directoryOf('/work/shop')),
    placeOf: { '/work/shop/src': '/work/shop' },
  }
  const { talkIn, page, asked } = await openPresets({ presets })
  fireEvent.click(screen.getByRole('tab', { name: /^Folders/u }))
  expect(directories()).toEqual(['/work/blog', '/work/notes', '/work/shop'])
  talkIn('here')
  expect(directories()).toEqual(['/work/shop', '/work/blog', '/work/notes'])
  search('Find a folder', 'blo')
  expect(directories()).toEqual(['/work/blog'])
  press('blog')
  expect(page()).toBe('agent-presets./work/blog')
  press('Follow again everywhere')
  expect(asked.followAgain).toHaveBeenCalledWith('host', '/work/blog')
  press(/^Codex uses general/u)
  pick(/^review/u)
  expect(asked.assignRole).toHaveBeenLastCalledWith('host', '/work/blog', { cliId: 'codex' }, 'review')
})

it('adds a directory and opens it', async () => {
  const { tellPresets, asked, page, labels } = await openPresets()
  fireEvent.click(screen.getByRole('tab', { name: /^Folders/u }))
  expect(screen.getByText('No folders yet')).toBeTruthy()
  asked.addDirectory.mockImplementationOnce((_host, path) => {
    tellPresets(stateOf(seatsOf(), directoryOf('/work/new')))
    return Promise.resolve({ ok: true, value: path })
  })
  press('Add folder…')
  await waitFor(() => { expect(page()).toBe('agent-presets./work/new') })
  expect(labels.get('agent-presets./work/new')?.()).toBe('new')
})

it('does not add the directory of conversations in no project', async () => {
  const { pick: pickDirectory, asked } = await openPresets()
  fireEvent.click(screen.getByRole('tab', { name: /^Folders/u }))
  pickDirectory.mockResolvedValueOnce({ paths: ['/docs/own'] })
  press('Add folder…')
  await screen.findByText('Conversations in no project are kept here; they begin as everywhere')
  expect(asked.addDirectory).not.toHaveBeenCalled()
})

it('asks before what a repository brings runs, and agrees only to what was shown', async () => {
  const server = (fingerprint: string, isAgreed: boolean) => (
    { id: 'mcp/db', kind: 'mcp', name: 'db', description: '', isLeftOut: false, run: { command: 'node db.js', fingerprint, isAgreed } } as const
  )
  const skill = { id: 'skill/check', kind: 'skill', name: 'check', description: 'Looks', isLeftOut: false } as const
  const own = { id: 'agent/editor', kind: 'agent', name: 'editor', description: 'Edits', isLeftOut: false } as const
  const { asked, look, open, tellPresets } = await openPresets({ presets: stateOf(seatsOf(), directoryOf('/work/shop', {}, [skill, server('one', false), own])) })
  act(() => { open('agent-presets./work/shop') })
  expect(look).toHaveBeenCalledWith('host')
  const item = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-oa-repository-item="${id}"]`)!
  press('Leave out', item('skill/check'))
  expect(asked.leaveOut).toHaveBeenCalledWith('host', '/work/shop', 'skill/check', true)
  expect(within(item('agent/editor')).queryByRole('button')).toBeNull()
  press('Look', item('mcp/db'))
  expect(screen.getByRole('alertdialog').textContent).toContain('node db.js')
  press('Include', screen.getByRole('alertdialog'))
  expect(asked.agree).toHaveBeenCalledWith('host', '/work/shop', ['one'])
  tellPresets(stateOf(seatsOf(), directoryOf('/work/shop', {}, [server('one', true)])))
  await waitFor(() => { expect(item('mcp/db').textContent).toContain('node db.js') })
})

it('says on the roles page where a role is used, also by what is turned off', async () => {
  const presets = stateOf(seatsOf({ 'codex/off': { here: 'review' } }), directoryOf('/work/shop', { claude: { here: 'review' } }))
  const { page } = await openPresets({ presets, page: 'agent-roles' })
  const role = document.querySelector<HTMLElement>('[data-oa-role="review"]')!
  await waitFor(() => { expect(role.textContent).toContain('Off of Codex, Claude in shop') })
  press('Remove', role)
  expect(screen.getByRole('alertdialog').textContent).toContain('Off of Codex, Claude in shop use it and will follow again')
  press('Cancel', screen.getByRole('alertdialog'))
  press('Agent presets')
  expect(page()).toBe('agent-presets')
})
