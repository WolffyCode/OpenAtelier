import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFeed, type PluginClient } from '@openatelier/contracts-backend'
import { chatApis, parseUserManifest, points, type Json, type PluginRecord } from '@openatelier/contracts-plugin'
import type { Registration } from '../src/index.ts'
import { RegistrationScope } from '../src/registration.ts'

const id = 'oa:user.mini'
const kind = 'oa:user.mini.chat'
const point = kind + '.model'
const tab = { id: 'first', kind } as const
const agentId = '19a74bcd-dc05-425d-a5cd-c68a67ff4aa1'
const create = { cwd: '/project', provider: 'codex', initialPrompt: '开始' }
const reply = { behavior: 'allow' }
const snapshot = { kind: 'snapshot', value: { agentIds: [agentId], subscriptionId: 'watch', requestId: 'ready' } }
const request = { kind: 'update', value: { type: 'agent_stream', payload: { agentId, event: {
  type: 'permission_requested', provider: 'codex', request: { id: 'ask', kind: 'tool', name: 'Bash', provider: 'codex' },
} } } }

function activate(context: Registration) {
  context.model(point, ({ api, connection, events }) => {
    const output: Json[] = []
    const model = {
      getSnapshot: () => output,
      async start() {
        assert.ok(connection.online)
        await api.invoke(chatApis.bootstrap.id)
        const agent = await api.invoke(chatApis.create.id, [create])
        if (!agent || typeof agent !== 'object' || !('id' in agent && typeof agent.id === 'string')) {
          throw new Error('Missing identity')
        }
        const own = new Set([tab.id])
        events.patch(own, { state: { agentId: agent.id } })
        const updates = api.subscribe(chatApis.watch.id, [[agent.id]])
        await api.invoke(chatApis.send.id, [agent.id, '继续'])
        for await (const item of updates) {
          output.push(item)
          const update = item as typeof request
          if (update.kind !== 'update' || update.value.type !== 'agent_stream') continue
          const { event } = update.value.payload
          if (event.type !== 'permission_requested') continue
          await api.invoke(chatApis.respond.id, [agent.id, event.request.id, reply])
          events.status(own, '继续', '执行中')
          break
        }
      },
    }
    return { exposed: ['start', 'getSnapshot'], reconcile() {}, model: () => model, dispose() {} }
  })
  context.view<{ getSnapshot(): Json[]; start(): Promise<void> }>(kind, ({ model, root, ui }) => {
    const send = ui.element('button', '', '开始')
    send.onclick = async () => { await model!.start(); root.textContent = JSON.stringify(model!.getSnapshot()) }
    root.append(send)
    return () => send.remove()
  })
}

for (const write of [true, false]) {
  test(write ? '用户对话卡只用公开接口建、发、收、答批准' : '清单少写权限，用户对话卡不能创建对话', async (t) => {
    const permissions = [points.tiles, 'oa:frontend.run', 'oa:app.read', 'oa:agents.read', 'oa:agents.write']
    const manifest = parseUserManifest({
      id, name: 'Mini', version: '1.0.0', frontend: 'frontend.mjs', apis: [],
      permissions: write ? permissions : permissions.slice(0, -1),
      points: [{ id: point, kind: 'model', mode: 'first', replaceable: false }],
      contributes: [{ kind: 'tab', id: kind, point: points.tiles }, { kind: 'model', id: point, point }],
    })
    const record: PluginRecord = { manifest, grants: permissions, kind: 'user', state: 'active', enabled: true, priority: 0 }
    const calls: unknown[] = []
    const feed = new PluginFeed<Json>(() => calls.push('released'))
    const unexpected = (): never => assert.fail()
    const client: PluginClient = {
      catalog: unexpected, changes: unexpected, connect: unexpected,
      async invoke(method, args, caller): Promise<Json> {
        calls.push([method, args, caller])
        if (method === chatApis.bootstrap.id) return { instanceId: 'server' }
        if (method === chatApis.create.id) return { id: agentId }
        return null
      },
      subscribe(...args) { calls.push(args); return feed },
    }
    const scope = new RegistrationScope(record, {
      client: () => client, apis: () => Object.values(chatApis), report: unexpected,
      surfaces: { at: unexpected, broken: unexpected,
        starting: unexpected, retry: unexpected, subscribe: unexpected, mount: unexpected, layer: unexpected },
      connection: { online: true, subscribe: unexpected, reconnect: assert.fail },
      kind: id => id === tab.id ? tab.kind : undefined,
      window: () => ({
        current: unexpected, open: unexpected, notify: unexpected, dialog: unexpected, layer: unexpected,
        close: unexpected, saved: unexpected,
        patch: (ids, fields) => calls.push([[...ids], fields]),
        status: (ids, ...args) => calls.push([[...ids], ...args]),
      }),
    })
    t.after(() => scope.dispose())
    scope.activate(activate)
    const pool = scope.entries.find(e => e.models)!.models!
    pool.reconcile([tab])
    const model = pool.model(tab) as { start(): Promise<void>; getSnapshot(): Json[] }
    feed.push(snapshot)
    feed.push(request)
    const started = model.start()
    const boot = [chatApis.bootstrap.id, {}, id]
    if (!write) {
      await assert.rejects(started, { code: 'oa:error.forbidden' })
      assert.deepEqual(calls, [boot])
      return
    }
    await started
    assert.deepEqual(model.getSnapshot(), [snapshot, request])
    assert.deepEqual(calls, [
      boot, [chatApis.create.id, [create], id], [[tab.id], { state: { agentId } }],
      [chatApis.watch.id, [[agentId]], id], [chatApis.send.id, [agentId, '继续'], id],
      [chatApis.respond.id, [agentId, 'ask', reply], id], [[tab.id], '继续', '执行中'], 'released',
    ])
  })
}
