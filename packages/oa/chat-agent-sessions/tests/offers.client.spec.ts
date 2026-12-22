// @vitest-environment jsdom
/** What a blank conversation can be started with is asked for its own directory, and only the last answer counts. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId, HostId, OptionsQuery } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterEach, expect, it, vi } from 'vitest'
import { DraftOffers, stillOffered } from '../src/client/directory/offers.ts'
import type { AgentChoice } from '../src/client/service.ts'

const draft = brandString<SessionId>('draft')
const quick = { id: 'quick', name: 'Quick', description: '', type: 'boolean', currentValue: false } as const
const writer = { id: 'writer', label: 'Writer', description: '' }

afterEach(() => { vi.restoreAllMocks() })

function setup() {
  let query: OptionsQuery | undefined
  const list = vi.fn(({ cwd }: { cwd: string }) => Promise.resolve({ ok: true, value: [{ id: 'one', suppliers: [], defaults: {}, personas: cwd === '/a' ? [writer] : [] }] }))
  const options = vi.fn((): Promise<unknown> => Promise.resolve({ ok: true, value: [quick] }))
  const offers = new DraftOffers({ remote: { oaAgentCatalog: { list, options } } } as never, () => query)
  const lookIn = (cwd: string | undefined) => {
    query = cwd === undefined ? undefined : { hostId: brandString<HostId>('h'), agentId: brandString<AgentId>('one'), cwd }
    offers.look(draft)
  }
  return { offers, options, list, lookIn, told: () => offers.current.getSnapshot().get(draft) }
}

it('asks once per directory and forgets the answer with the choice', async () => {
  const { options, lookIn, told } = setup()
  lookIn('/a')
  lookIn('/a')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [quick] }) })
  expect(options).toHaveBeenCalledTimes(1)
  lookIn('/b')
  expect(told()).toEqual({})
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [], options: [quick] }) })
  lookIn(undefined)
  expect(told()).toBeUndefined()
})

it('does not take the late answer about the directory left', async () => {
  const { options, lookIn, told } = setup()
  const late = Promise.withResolvers<unknown>()
  options.mockReturnValueOnce(late.promise)
  lookIn('/a')
  lookIn('/b')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [], options: [quick] }) })
  late.resolve({ ok: true, value: [] })
  await late.promise
  await Promise.resolve()
  expect(told()).toEqual({ personas: [], options: [quick] })
})

it('has an agent without switches of its own offer the rest', async () => {
  const { options, lookIn, told } = setup()
  options.mockResolvedValueOnce({ ok: false, error: { code: 'oa/unsupported' } })
  lookIn('/a')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [] }) })
})

it('shows what is known while the agent still starts to say its switches', async () => {
  const { options, list, lookIn, told } = setup()
  const late = Promise.withResolvers<unknown>()
  options.mockReturnValueOnce(late.promise)
  lookIn('/a')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer] }) })
  late.resolve({ ok: true, value: [quick] })
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [quick] }) })
  // The list waits for the agent named; without it the entry may still be loading and names no persona.
  expect(list).toHaveBeenCalledWith({ hostId: 'h', agentId: 'one', cwd: '/a' })
})

it('asks again only when the user does something for it, not with every change, and does not call it none', async () => {
  const { offers, options, list, lookIn, told } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  options.mockResolvedValueOnce({ ok: false, error: { code: 'oa/conflict' } })
  lookIn('/a')
  expect(await offers.of(draft)).toEqual({ personas: [writer] })
  expect(told()).toEqual({ personas: [writer] })
  // Typing changes the conversation too, and each question may start the agent.
  for (let typed = 0; typed < 5; typed++) lookIn('/a')
  expect(options).toHaveBeenCalledTimes(1)
  // What is known stays on screen meanwhile, and is not asked for again.
  offers.lookAgain(draft)
  expect(told()).toEqual({ personas: [writer] })
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [quick] }) })
  offers.lookAgain(draft)
  expect(options).toHaveBeenCalledTimes(2)
  expect(list).toHaveBeenCalledTimes(1)
})

it('asks once more by itself when the Host gave up waiting, and only once', async () => {
  const { offers, options, list, lookIn, told } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const gaveUp = { ok: false, error: { code: 'oa/offline' } }
  options.mockResolvedValueOnce(gaveUp)
  list.mockResolvedValueOnce({ ok: false, error: { code: 'oa/timeout' } } as never)
  lookIn('/a')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [quick] }) })
  expect(options).toHaveBeenCalledTimes(2)
  options.mockResolvedValue(gaveUp)
  lookIn('/b')
  expect(await offers.of(draft)).toEqual({ personas: [] })
  expect(options).toHaveBeenCalledTimes(4)
})

it('can be waited for, and leaves out what cannot be read', async () => {
  const { offers, options, lookIn } = setup()
  lookIn('/a')
  expect(await offers.of(draft)).toEqual({ personas: [writer], options: [quick] })
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  options.mockRejectedValueOnce(new Error('lost'))
  lookIn('/b')
  expect(await offers.of(draft)).toEqual({ personas: [] })
  expect(warned).toHaveBeenCalledTimes(1)
  lookIn(undefined)
  expect(await offers.of(draft)).toBeUndefined()
})

it('sends only what is still offered', () => {
  const choice: AgentChoice = {
    agentId: brandString<AgentId>('one'), modeId: 'ask', personaId: 'writer',
    config: [{ configId: 'quick', value: true }, { configId: 'gone', value: 'x' }],
  }
  for (const unknown of [undefined, {}]) expect(stillOffered(choice, unknown)).toEqual(choice)
  expect(stillOffered(choice, { personas: [] })).toEqual({ agentId: 'one', modeId: 'ask', config: choice.config })
  expect(stillOffered(choice, { personas: [writer], options: [quick] })).toEqual({ ...choice, config: [{ configId: 'quick', value: true }] })
  expect(stillOffered(choice, { personas: [], options: [] })).toEqual({ agentId: 'one', modeId: 'ask' })
})
