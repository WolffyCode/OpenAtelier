import { statSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentEntry, AgentId, Cursor, HostId, MessageId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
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

it('checks the caller on every request and serializes concurrent creations across a family', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const rows = [base, { ...base, ref: ref('other') }]
  const cancel = vi.fn().mockResolvedValue(undefined)
  const tools = new Delegation({
    catalog: { list: () => Promise.resolve([agent]) },
    index: { list: () => Promise.resolve(rows), archive: vi.fn(), rename: vi.fn() },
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
        yield { kind: 'baseline', cursor: brandString<Cursor>('a'), page: { rows: [], pending: [], state: {}, hasEarlier: false } }
      },
    },
  }, hostId, { maxDepth: 2, maxRunning: 1, maxOpen: 3 }, {
    waiting: () => false,
    send: vi.fn().mockResolvedValue({ status: 'accepted' }),
  })
  let service = await listen(root, tools)
  const first = service.launch('root')
  const call = async (name: string, args: object, headers: Record<string, string> = first.headers) => {
    const response = await fetch(first.url, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args } }),
    })
    return { status: response.status, text: await response.text() }
  }
  try {
    expect(statSync(join(root, 'oa/delegation.key')).mode & 0o777).toBe(0o600)
    expect((await call('list_agents', {}, {})).status).toBe(403)
    expect((await call('list_agents', {}, { ...first.headers, Origin: 'https://example.invalid' })).status).toBe(403)
    const results = await Promise.all([1, 2].map(() => call('create_agent', { title: 'Child', prompt: 'Test' })))
    expect(results.filter(reply => reply.text.includes('maxRunning'))).toHaveLength(1)
    expect(rows).toHaveLength(3)
    const target = { agentId: 'child2' }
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
