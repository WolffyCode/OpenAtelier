import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, type AgentMessageReceipt, type CreateWorkspaceRequestOptions } from '@openatelier/contracts-backend'
import { createChatModel, canSend } from '../../src/client/model/index.ts'
import { draftCreationKey } from '../../src/client/model/composer/creation-key.ts'
import { agent, fixture, flush, opened, prompt, target } from './fixtures.ts'

const image = { type: 'uploaded_file', id: 'i', fileName: '图.png', path: '/uploads/i', mimeType: 'image/png', size: 4, role: 'image' } as const
const file = { type: 'uploaded_file', id: 'f', fileName: '文件', path: '/uploads/f', mimeType: 'text/plain', size: 2 } as const

test('已有工作区仅附件首发，附件顺序和两个编号与完整请求绑定', async (t) => {
  const f = fixture()
  const model = createChatModel({ draftId: 'draft', attachments: [image, file] })
  t.after(model.dispose)
  await model.connect(f.api)
  assert.ok(canSend(model.getSnapshot()))
  await model.commands.composer.send()
  const request = { config: { provider: 'codex', cwd: agent.cwd }, workspaceId: target.workspaceId,
    clientMessageId: 'draft:initial-message', initialPrompt: '', attachments: [file, image] }
  assert.deepEqual(f.creates, [{ ...request, idempotencyKey: draftCreationKey('draft', request) }])
  assert.deepEqual(model.getSnapshot().composer.attachments, [])
})

for (const source of [{ kind: 'managed_directory' }, { kind: 'directory', path: '/repo' }] as const) {
  test('新建目录的同稿重试保持键，改稿换键，回包错误不丢附件 ' + source.kind, async (t) => {
    const requests: CreateWorkspaceRequestOptions[] = []
    const f = fixture({
      [methods.workspaces]: async () => ({ requestId: 'list', entries: [], emptyProjects: [],
        pageInfo: { hasMore: false, prevCursor: null, nextCursor: null } }),
      [methods.createWorkspace]: async (input) => {
        requests.push(input)
        return { requestId: 'create', setupTerminalId: null, workspace: null, error: '目录拒绝' }
      },
    })
    const model = createChatModel({ draftId: 'd', source, text: '  首句  ', attachments: [image, file] })
    t.after(model.dispose)
    await model.connect(f.api)
    const c = model.commands.composer
    await c.send()
    const { text, attachments, reason } = model.getSnapshot().composer.kept[0]!
    assert.deepEqual({ text, attachments, reason }, { text: '首句', attachments: [file, image], reason: '目录拒绝' })
    const request = { source, agent: { provider: 'codex', ...(source.kind === 'directory' && { cwd: '/repo' }),
      initialPrompt: '首句', clientMessageId: 'd:initial-message', attachments: [file, image] },
    firstAgentContext: { prompt: '首句', attachments: [file, image] } }
    assert.deepEqual(requests[0], { ...request, idempotencyKey: draftCreationKey('d', { request, launchTarget: { kind: 'chat' } }) })
    await c.retryInitial()
    assert.deepEqual(requests[1], requests[0])
    c.restoreUnsent()
    c.setText('改过')
    await c.send()
    assert.notEqual(requests[2]?.idempotencyKey, requests[0]?.idempotencyKey)
    assert.equal(f.creates.length, 0)
  })
}

test('附件变更也是新稿，失败只找回旧稿，单独上传失败时禁发', async (t) => {
  const result = Promise.withResolvers<AgentMessageReceipt>()
  const f = fixture({ [methods.send]: async () => result.promise })
  const model = createChatModel({ target, text: '原句', attachments: [image] })
  t.after(model.dispose)
  await model.connect(f.api)
  const c = model.commands.composer
  const snapshot = () => model.getSnapshot().composer
  const sending = c.send()
  await c.addFiles!([new File(['a'], '文件')], async () => ({ requestId: 'f', file, error: null }))
  result.reject(new Error('未收到回执'))
  await sending
  assert.deepEqual(snapshot().kept.map(({ id, ...message }) => message), [{ text: '原句', attachments: [image], step: 'unsent' }])
  assert.deepEqual(snapshot().attachments.map(a => a.attachment), [file])
  c.restoreUnsent()
  assert.deepEqual(snapshot().attachments.map(a => a.attachment), [image])
  assert.deepEqual(snapshot().kept.map(({ id, ...message }) => message), [{ text: '', attachments: [file], step: 'unsent' }])
  await c.addFiles!([new File(['x'], 'x')], async () => ({ failure: { name: 'Error', message: '上传失败' } }))
  assert.equal(canSend(model.getSnapshot()), false)
})

test('先画待发气泡，成功后等对应消息，排队和失败立即撤下', async (t) => {
  let reply = Promise.withResolvers<AgentMessageReceipt>()
  const { model, state, feed } = await opened({ [methods.send]: () => reply.promise })
  t.after(model.dispose)
  const send = (text: string) => {
    model.commands.composer.setText(text)
    reply = Promise.withResolvers<AgentMessageReceipt>()
    return model.commands.composer.send()
  }
  const pending = () => state().composer.outgoing
  const first = send('甲')
  const one = pending()[0]!
  assert.equal(one.text, '甲')
  reply.resolve({ messageId: one.messageId })
  await first
  const second = send('乙')
  const two = pending()[1]!
  assert.equal(two.text, '乙')
  feed.live(1, prompt(one.messageId, '甲'))
  await flush()
  assert.deepEqual(pending(), [two])
  reply.resolve({ messageId: two.messageId, deliveryStatus: 'queued', guidance: '稍后' })
  await second
  assert.deepEqual(pending(), [])
  const third = send('丙')
  reply.reject(new Error('拒绝'))
  await third
  assert.deepEqual(pending(), [])
  assert.equal(state().composer.text, '丙')
})
