// @vitest-environment jsdom
/** What a blank conversation can be started with is asked for its own directory, and only the last answer counts. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId, HostId, OptionsQuery } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, vi } from 'vitest'
import { DraftOffers, stillOffered } from '../src/client/directory/offers.ts'
import type { AgentChoice } from '../src/client/service.ts'

const draft = brandString<SessionId>('draft')
const quick = { id: 'quick', name: 'Quick', description: '', type: 'boolean', currentValue: false } as const
const writer = { id: 'writer', label: 'Writer', description: '' }

function setup() {
  let query: OptionsQuery | undefined
  const list = vi.fn(({ cwd }: { cwd: string }) => Promise.resolve({ ok: true, value: [{ id: 'one', personas: cwd === '/a' ? [writer] : [] }] }))
  const options = vi.fn((): Promise<unknown> => Promise.resolve({ ok: true, value: [quick] }))
  const offers = new DraftOffers({ remote: { oaAgentCatalog: { list, options } } } as never, () => query)
  const lookIn = (cwd: string | undefined) => {
    query = cwd === undefined ? undefined : { hostId: brandString<HostId>('h'), agentId: brandString<AgentId>('one'), cwd }
    offers.look(draft)
  }
  return { offers, options, lookIn, told: () => offers.current.getSnapshot().get(draft) }
}

it('asks once per directory and forgets the answer with the choice', async () => {
  const { options, lookIn, told } = setup()
  lookIn('/a')
  lookIn('/a')
  await vi.waitFor(() => { expect(told()).toEqual({ personas: [writer], options: [quick] }) })
  expect(options).toHaveBeenCalledTimes(1)
  lookIn('/b')
  expect(told()).toBeUndefined()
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

it('can be waited for, and tells nothing when it cannot be read or no agent starts the conversation', async () => {
  const { offers, options, lookIn } = setup()
  lookIn('/a')
  expect(await offers.of(draft)).toEqual({ personas: [writer], options: [quick] })
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  options.mockRejectedValueOnce(new Error('lost'))
  lookIn('/b')
  expect(await offers.of(draft)).toBeUndefined()
  expect(warned).toHaveBeenCalledTimes(1)
  lookIn(undefined)
  expect(await offers.of(draft)).toBeUndefined()
})

it('sends only what is still offered', () => {
  const choice: AgentChoice = {
    agentId: brandString<AgentId>('one'), modeId: 'ask', personaId: 'writer',
    config: [{ configId: 'quick', value: true }, { configId: 'gone', value: 'x' }],
  }
  expect(stillOffered(choice, undefined)).toBe(choice)
  expect(stillOffered(choice, { personas: [writer], options: [quick] })).toEqual({ ...choice, config: [{ configId: 'quick', value: true }] })
  expect(stillOffered(choice, { personas: [], options: [] })).toEqual({ agentId: 'one', modeId: 'ask' })
})
