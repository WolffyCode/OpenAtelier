import { methods } from '@openatelier/contracts-backend'
import { canSend, createChatModel, type Draft } from '../../src/client/model/index.ts'
import { mountChatContent } from '../../src/client/views/index.ts'
import { agent, fixture, providers, target } from '../model/fixtures.ts'

export async function open(draft: Draft = {}) {
  const f = fixture({ [methods.setMode]: async () => { throw new Error('不能切换权限') } })
  const model = createChatModel({ target, ...draft })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  const root = document.createElement('div')
  root.style.cssText = 'width:480px;height:400px'
  document.body.append(root)
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  return {
    async status(status: 'running' | 'waiting' | 'idle') {
      const pendingPermissions = status === 'waiting'
        ? [{ id: 'approval', provider: 'codex', kind: 'tool' as const, name: 'Read', input: {} }] : []
      feed.snapshot({ ...agent, status: status === 'running' ? 'running' : 'idle', pendingPermissions })
      await new Promise(resolve => setTimeout(resolve))
    },
    async refuse() {
      const availableModes = ['ask', 'plan'].map(id => ({ id, label: id }))
      feed.snapshot({ ...agent, availableModes, currentModeId: 'ask' })
      await new Promise(resolve => setTimeout(resolve))
      await model.commands.choices.setMode!('plan')
    },
    text: () => model.getSnapshot().composer.text,
    interrupt: () => model.commands.composer.send('interrupt'),
    sent: () => f.sends,
    calls: () => f.calls,
  }
}

/** A first message without a reply, in a window where the providers are still being checked. */
export async function reopened() {
  const checked = Promise.withResolvers<void>()
  const f = fixture({ [methods.providers]: async () => {
    await checked.promise
    return providers
  } })
  const model = createChatModel({ kept: [{ id: 'one', text: '第一句', attachments: [], step: 'sent' }] })
  void model.connect(f.api)
  const root = document.createElement('div')
  root.style.cssText = 'width:480px;height:400px'
  document.body.append(root)
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  return { checked: () => checked.resolve(), created: () => f.creates.map(input => input.initialPrompt) }
}

export async function archived() {
  const receipt = Promise.withResolvers<void>()
  const closed = { ...agent, archivedAt: '2026-01-02T00:00:00Z' }
  const pending = Promise.withResolvers<never>()
  let attempts = 0
  const f = fixture({
    [methods.get]: async () => ({ agent: closed, project: null }),
    [methods.restore]: async () => {
      if (++attempts === 1) return pending.promise
      model.receiveAgent(agent)
      return receipt.promise
    },
  })
  const model = createChatModel({ target, text: '保留原文' })
  await model.connect(f.api)
  const root = document.createElement('div')
  root.style.cssText = 'width:480px;height:400px'
  document.body.append(root)
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  await model.commands.composer.send('steer')
  return {
    finish: () => receipt.resolve(),
    reject: () => pending.reject(new Error('没能恢复')),
    status: () => ({ attempts, sent: f.sends.length, ready: canSend(model.getSnapshot()) }),
  }
}

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

/** Hold the native result independently of the timeline so each visible state can be inspected. */
export async function delivery(initial: boolean, files: string[] = []) {
  const created = Promise.withResolvers<typeof agent>()
  const sent = Promise.withResolvers<void>()
  let id = ''
  const f = fixture({
    [methods.create]: async (input) => {
      id = input.clientMessageId!
      return created.promise
    },
    [methods.send]: async (_agent, _text, options) => {
      id = options!.messageId!
      await sent.promise
      return { messageId: id, deliveryStatus: 'queued', guidance: 'wait' }
    },
  })
  let model = createChatModel({
    ...(!initial && { target }),
    attachments: files.map((fileName, index) => ({
      type: 'uploaded_file', fileName, id: String(index), mimeType: 'text/plain', size: 1, path: '/uploads/' + index,
    })),
  })
  await model.connect(f.api)
  const root = document.createElement('div')
  root.style.cssText = 'width:440px;height:322px'
  document.body.append(root)
  const mount = () => mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  let view = mount()
  if (!initial) f.feeds[0]!.snapshot({ ...agent, status: 'running' })
  await frame()
  return {
    async create(success: boolean) {
      const live = { ...agent, status: 'running' as const, title: '第一句' }
      if (success) created.resolve(live)
      else created.reject(new Error('建对话失败'))
      await frame()
      if (success) f.feeds[0]!.snapshot(live)
    },
    async arrive(text: string, image?: string) {
      const images = image ? [{ id: 'picture', fileName: image, mimeType: 'image/png', path: '/uploads/image', size: 1 }] : []
      f.feeds[0]!.live(1, { type: 'user_message', clientMessageId: id, text, images })
      sent.resolve()
      await frame()
    },
    async fast(text: string) {
      model.commands.composer.setText(text)
      const sending = model.commands.composer.send()
      f.feeds[0]!.live(1, { type: 'user_message', clientMessageId: id, text })
      sent.resolve()
      await sending
    },
    async remount() { view.dispose(); view = mount(); await frame() },
    async reopen() {
      view.dispose()
      await model.dispose()
      model = createChatModel({ target })
      await model.connect(f.api)
      view = mount()
      const feed = f.feeds.at(-1)!
      feed.snapshot(agent)
      feed.live(1, { type: 'user_message', clientMessageId: id, text: '' })
      await frame()
    },
    async queued() { sent.resolve(); await frame() },
    async follow() { f.feeds[0]!.live(2, { type: 'assistant_message', text: '正在回答' }); await frame() },
    async inspect() {
      await frame()
      const shadow = root.firstElementChild!.shadowRoot!
      const editor = shadow.querySelector('.surface')!
      return {
        hello: !shadow.querySelector<HTMLElement>('.hello')!.hidden,
        hidden: shadow.querySelector<HTMLElement>('.transcript')!.hidden,
        gap: root.getBoundingClientRect().bottom - editor.getBoundingClientRect().bottom,
        editor: editor.getBoundingClientRect().toJSON(),
        placeholder: shadow.querySelector('textarea')!.placeholder,
        folder: shadow.querySelector('.below .fixed')?.textContent,
        status: shadow.querySelector('.activity')?.textContent,
        notice: shadow.querySelector('.notice')?.textContent,
        failure: [...shadow.querySelectorAll('.outgoing .assistant :is(.summary, .markdown, button)')].map(node => node.textContent),
        stop: !!shadow.querySelector('.send[aria-label="停止"]:enabled'),
        files: shadow.querySelectorAll('.attachment-item.ready').length,
        cancel: f.calls.filter(item => item === 'cancel/' + agent.id).length,
        pending: shadow.querySelectorAll('.outgoing .userRow').length,
        rows: shadow.querySelectorAll('.userRow').length,
        names: [...shadow.querySelectorAll('.userRow .sent-files span')].map(node => node.textContent),
        text: shadow.querySelector('.userRow .bubble')?.textContent,
        draft: shadow.querySelector('textarea')!.value,
      }
    },
  }
}

export async function unchecked() {
  const f = fixture({ [methods.watchCreation]: () => { throw new Error('查询失败') } })
  const model = createChatModel({ kept: [{ id: 'one', text: '待核对', attachments: [], step: 'sent',
    creation: { kind: 'agent', idempotencyKey: 'original' } }] })
  const root = document.body.appendChild(document.createElement('div'))
  root.style.cssText = 'width:480px;height:400px'
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  await model.connect(f.api)
  return { created: () => f.creates.length }
}

export async function interrupted() {
  const f = fixture({
    [methods.create]: async () => { throw new Error('Daemon client closed') },
    [methods.watchCreation]: () => { throw new Error('查询失败') },
  })
  const attachments = ['一.png', '二.png', '三.png'].map((fileName, index) => ({ type: 'uploaded_file', id: 'pic' + index, fileName,
    path: '/uploads/pic' + index, mimeType: 'image/png', role: 'image', size: 1 } as const))
  const model = createChatModel({ text: '带图首发', attachments })
  const root = document.body.appendChild(document.createElement('div'))
  root.style.cssText = 'width:440px;height:322px'
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
  await model.connect(f.api)
  await model.commands.composer.send()
  return root
}
