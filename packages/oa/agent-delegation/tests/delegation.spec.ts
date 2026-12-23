import { statSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentEntry, AgentId, Cursor, HostId, TaskId, MessageId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { Delegation } from '../src/tools.ts'
import { listen } from '../src/server.ts'

const hostId = brandString<HostId>('local')
const agentId = brandString<AgentId>('codex')
const supplierId = brandString<SupplierId>('test')
const ref = (id: string) => ({ id: brandString<OaSessionId>(id), hostId })
const base: SessionEntry = {
  ref: ref('root'), agentId, supplierId, modeId: 'auto', modelId: 'test-model', cwd: '/tmp', title: 'Test',
  status: 'idle', reachable: true, recovery: 'ready', actions: [], updatedAt: 1, archived: false, unread: false,
}
const agent: AgentEntry = {
  hostId, id: agentId, order: 0, label: 'Test', availability: 'ready', login: 'authenticated',
  inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: ['create'], defaults: { supplierId },
  modes: [{ id: 'auto', label: 'Auto', description: '', standing: { level: 'ask-beyond-workspace', practice: 'works-in-sandbox' }, unattended: false }],
  suppliers: [{ id: supplierId, label: 'Test', official: false, status: 'ready', models: [{ id: 'test-model', label: 'Test', description: '', strengths: [] }] }],
}

async function setup(root: string) {
  const rows = [base, { ...base, ref: ref('other') }]
  const cancel = vi.fn().mockResolvedValue(undefined)
  const agents = [agent]
  const rename = vi.fn().mockResolvedValue(undefined)
  const archive = vi.fn().mockResolvedValue(undefined)
  const send = vi.fn().mockResolvedValue({ status: 'accepted' })
  const tools = new Delegation({
    catalog: { list: () => Promise.resolve(agents) },
    index: { list: () => Promise.resolve(rows), archive, rename },
    delegation: {
      opening: () => false, accepted: () => false,
      create: async ({ parent }) => {
        const child = ref('child' + String(rows.length))
        await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
        rows.push({ ...base, ref: child, ...parent ? { parent } : {}, status: 'running' })
        return child
      },
      send: (_ref, { operationId }) => Promise.resolve({ operationId, messageId: brandString<MessageId>('m'), status: 'accepted' }),
    },
    conversation: {
      cancel,
      follow: async function* () {
        const task = {
          kind: 'command', status: 'running', id: brandString<TaskId>('shell'), title: 'Background work', detail: '', actions: [],
        } as const
        yield { kind: 'baseline', cursor: brandString<Cursor>('a'), page: { rows: [], pending: [], state: { tasks: [task] }, hasEarlier: false } }
      },
    },
  }, hostId, { maxDepth: 2, maxRunning: 1, maxOpen: 3 }, {
    waiting: () => false,
    send,
  })
  const service = await listen(root, tools)
  const first = service.launch('root')
  const call = async (name: string, args: object, headers: Record<string, string> = first.headers) => {
    const response = await fetch(first.url, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args } }),
    })
    return { status: response.status, text: await response.text() }
  }
  return { first, rows, agents, send, cancel, rename, archive, service, tools, call }
}

it('checks the caller on every request and serializes concurrent creations across a family', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const test = await setup(root)
  const { first, rows, tools, call, cancel } = test
  let service = test.service
  try {
    expect(statSync(join(root, 'oa/delegation.key')).mode & 0o777).toBe(0o600)
    expect((await call('list_agents', {}, {})).status).toBe(403)
    expect((await call('list_agents', {}, { ...first.headers, Origin: 'https://example.invalid' })).status).toBe(403)
    const results = await Promise.all([1, 2].map(() => call('create_agent', { title: 'Child', prompt: 'Test' })))
    expect(results.filter(reply => reply.text.includes('maxRunning'))).toHaveLength(1)
    expect(rows).toHaveLength(3)
    const target = { agentId: 'child2' }
    expect((await call('get_agent_status', target)).text).toContain('Background work')
    expect((await call('cancel_agent', target, service.launch('other').headers)).text).toContain('No such agent')
    expect(cancel).not.toHaveBeenCalled()
    service.close()
    service = await listen(root, tools)
    expect((await call('cancel_agent', target)).text).toContain('Stopped')
    expect(cancel).toHaveBeenCalledOnce()
    rows[0] = { ...base, archived: true }
    expect((await call('list_agents', {}, service.launch('child2').headers)).status).toBe(403)
  } finally {
    service.close()
    tools.close()
  }
})

const task = { title: 'Review', prompt: 'Inspect' }

it('requires an explicit connection when crossing CLIs with no configured default and multiple connections', async (context) => {
  const { call, rows, agents, tools, service } = await setup(isolation(context).env.OA_DATA_ROOT)
  const claude = brandString<AgentId>('claude-code')
  rows[0] = { ...base, agentId: claude }
  const official = brandString<SupplierId>('official')
  const primary = { ...agent.suppliers[0]!, defaultModelId: 'test-model' }
  const other = { ...primary, official: true, id: official }
  agents[0] = { ...agent, suppliers: [other, primary], defaults: { supplierId: official, isSupplierSet: false } }
  agents.push({ ...agent, id: claude })
  try {
    const response = await call('create_agent', { ...task, provider: 'codex' })
    expect(response.text).toContain('official')
    expect(response.text).toContain('test')
    expect(rows).toHaveLength(2)
    agents[0] = { ...agents[0], defaults: { supplierId, isSupplierSet: true } }
    expect((await call('create_agent', { ...task, provider: 'codex' })).text).toContain('accepted')
  } finally { service.close(); tools.close() }
})

it.for(['rename', 'send'])('archives a new child on a failed %s', async (stage, context) => {
  const test = await setup(isolation(context).env.OA_DATA_ROOT)
  test[stage === 'rename' ? 'rename' : 'send'].mockRejectedValueOnce(new Error('refused'))
  try {
    await test.call('create_agent', task)
    expect(test.archive).toHaveBeenCalledWith(ref('child2'), expect.any(AbortSignal))
  } finally { test.service.close(); test.tools.close() }
})

it('answers queries during an unfinished creation', async (context) => {
  const { rename, call, service, tools } = await setup(isolation(context).env.OA_DATA_ROOT)
  const blocked = Promise.withResolvers<undefined>()
  const started = Promise.withResolvers<undefined>()
  rename.mockImplementationOnce(() => { started.resolve(undefined); return blocked.promise })
  const pending = call('create_agent', task)
  try {
    await started.promise
    const result = await Promise.race([call('list_agents', {}), new Promise<null>((resolve) => { setTimeout(resolve, 1000, null) })])
    expect(result?.text).toContain('child2')
  } finally {
    blocked.resolve(undefined)
    await pending
    service.close()
    tools.close()
  }
})
