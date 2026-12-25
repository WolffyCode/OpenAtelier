// @vitest-environment jsdom
/** That nobody is signed in keeps a conversation only where the Host says so for its own directory. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentEntry, AgentId, HostId, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { afterEach, expect, it, vi } from 'vitest'
import { SignIns } from '../src/client/directory/sign-ins.ts'

afterEach(() => { vi.restoreAllMocks() })

const supplier = (id: string, problem?: SupplierEntry['problem']): SupplierEntry => ({
  id: brandString<SupplierId>(id), label: id, official: id === 'official', status: 'ready', models: [], ...problem === undefined ? {} : { problem },
})
const agentWith = (...suppliers: SupplierEntry[]): AgentEntry => ({
  hostId: brandString<HostId>('h'), id: brandString<AgentId>('one'), order: 0, label: 'One', availability: 'ready', login: 'signed-out', suppliers,
  modes: [], defaults: {}, inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: ['create'],
})
const agent = agentWith(supplier('official', 'signed-out'), supplier('work', 'signed-out'), supplier('relay', 'key-missing'))

function setup() {
  let there = agent
  const list = vi.fn((_query: object): Promise<unknown> => Promise.resolve({ ok: true, value: [there] }))
  const signIns = new SignIns({ remote: { oaAgentCatalog: { list } } } as never, brandString<HostId>('h'))
  const seen = (cwd: string | undefined, entry = agent) => {
    const { login, suppliers } = signIns.seen(entry, cwd)
    return [login, ...suppliers.map(({ problem }) => problem)]
  }
  return { list, signIns, seen, answer: (entry: AgentEntry) => { there = entry } }
}

it('says nothing of a sign-in until the directory was looked at, and then what holds there', async () => {
  const { list, seen, answer } = setup()
  answer(agentWith(supplier('official'), supplier('work', 'signed-out')))
  expect(seen('/a')).toEqual(['checking', undefined, undefined, 'key-missing'])
  seen('/a')
  await vi.waitFor(() => { expect(seen('/a')).toEqual(['signed-out', undefined, 'signed-out', 'key-missing']) })
  expect(list.mock.calls).toEqual([[{ hostId: 'h', agentId: 'one', cwd: '/a' }]])
  expect(seen(undefined)).toEqual(['signed-out', 'signed-out', 'signed-out', 'key-missing'])
  seen('/a', agentWith(supplier('official')))
  expect(list).toHaveBeenCalledTimes(1)
})

it('takes no missing sign-in for certain when the directory cannot be looked at', async () => {
  const { list, seen } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  list.mockResolvedValueOnce({ ok: false, error: { code: 'oa/timeout' } })
  seen('/a')
  await vi.waitFor(() => { expect(seen('/a')).toEqual(['signed-out', undefined, undefined, 'key-missing']) })
  list.mockRejectedValueOnce(new Error('gone'))
  seen('/b')
  await vi.waitFor(() => { expect(seen('/b')).toEqual(['signed-out', undefined, undefined, 'key-missing']) })
})

it('looks again where one was missing, which stands until the answer', async () => {
  const { list, signIns, seen, answer } = setup()
  seen('/a')
  await vi.waitFor(() => { expect(seen('/a')[1]).toBe('signed-out') })
  answer(agentWith(supplier('official'), supplier('work')))
  signIns.recheck()
  signIns.recheck()
  expect(seen('/a')[1]).toBe('signed-out')
  await vi.waitFor(() => { expect(seen('/a')).toEqual(['signed-out', undefined, undefined, 'key-missing']) })
  expect(list).toHaveBeenCalledTimes(2)
  signIns.recheck()
  expect(list).toHaveBeenCalledTimes(2)
})
