import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { methods, remoteError, type Args, type CallMethod, type Method } from '@openatelier/contracts-backend'
import { a, b, first, page, setup, snapshot, text, update } from './fixture.ts'

const official = {
  id: 'oa:chat', name: '对话', version: '1.0.0', apis: [], contributes: [],
  permissions: ['oa:app.read', 'oa:agents.read', 'oa:agents.write'],
}

test('同一条连接的原调用和插件调用逐项保留参数、返回、消息顺序和错误字段', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const f = await setup(t, root, undefined, [official])
  const { backend, plugins } = await f.connect()
  const observed: unknown[][] = []
  const record = (id: Method, args: unknown[]) => { observed.push([id, ...args]) }
  for (const id of Object.values(methods)) {
    const handler = f.backend[id]
    Object.assign(f.backend, { [id]: (...args: unknown[]) => {
      record(id, args)
      return Reflect.apply(handler, f.backend, args)
    } })
  }
  const fault = {
    name: 'NativeDeliveryError', message: text, code: 'PROVIDER_REJECTED', serverId: 'server', outcome: 'unknown',
    cause: { code: 'NATIVE', hints: [null, '原话', { retry: false }] }, agent: snapshot(a), extra: { count: 0 },
  }
  const send = f.backend[methods.send]
  f.backend[methods.send] = async (...args) => {
    const receipt = await send(...args)
    if (args[0] === b) throw Object.assign(new Error(fault.message), fault)
    return { ...receipt, extra: ['原样', null, { index: 0 }] }
  }
  async function run(plugin: boolean) {
    const output: unknown[] = []
    const call = async <M extends CallMethod>(id: M, ...args: Args<M>) => {
      const result = plugin
        ? await plugins.invoke(id, id === methods.bootstrap ? {} : args, official.id)
        : await Reflect.apply(backend[id], backend, args)
      output.push(result)
    }
    await call(methods.bootstrap)
    await call(methods.providers, { cwd: '/example' })
    await call(methods.create, { agentId: a, initialPrompt: text, provider: 'codex', workspaceId: 'work',
      idempotencyKey: 'create', clientMessageId: 'initial' })
    await call(methods.get, { agentId: a })
    const args: Args<typeof methods.watch> = [[a], { cursors: { [a]: { epoch: 'epoch', seq: 4 } } }]
    const stream = plugin ? plugins.subscribe(methods.watch, args, official.id) : backend[methods.watch](...args)
    const reader = stream[Symbol.asyncIterator]()
    const items = [(await reader.next()).value, (await reader.next()).value]
    assert.deepEqual(items, [first(a), update(a)])
    output.push(items)
    await call(methods.fetch, a, page)
    await call(methods.send, a, text, { messageId: 'second', activeTurnBehavior: 'queue' })
    await call(methods.respond, a, 'request', { behavior: 'allow', updatedInput: { exact: text } })
    await call(methods.cancel, a)
    await assert.rejects(call(methods.send, b, text), (error) => {
      const data = remoteError(error)
      assert.deepEqual(data, fault)
      output.push(data)
      return true
    })
    await stream.release()
    const source = f.watches.at(-1)!
    await source.released
    assert.equal(source.count(), 1)
    return { received: observed.splice(0), output }
  }
  const direct = await run(false)
  assert.equal(direct.received.length, 10)
  assert.deepEqual(await run(true), direct)
})
