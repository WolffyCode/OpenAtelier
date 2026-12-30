import type { QueueSnapshot } from '@openatelier/contracts-backend'
import { createChatModel, type ComposerState } from '../../src/client/model/index.ts'
import { queueBar, queueStyles } from '../../src/client/views/composer/queue/index.ts'
import { styles } from '../../src/client/views/styles.ts'

type Row = NonNullable<QueueSnapshot['data']>['items'][number]
type Options = {
  status?: QueueSnapshot['status']
  held?: boolean
  pending?: string[]
  items?: Partial<Row>[]
}

export function mount(width = 640) {
  const model = createChatModel()
  let state = model.getSnapshot()
  const calls: string[] = []
  const receipt = Promise.withResolvers<boolean>()
  const commands = {
    ...model.commands,
    composer: {
      ...model.commands.composer,
      async editQueued(id: string) { calls.push('edit ' + id) },
      async removeQueued(id: string) { calls.push('remove ' + id) },
      async sendQueuedNow(id: string) {
        calls.push('send ' + id)
        if (id === 'failed') throw new Error('未成功')
        if (id === 'waiting') return receipt.promise
        return id === 'accepted'
      },
      retryQueue() { calls.push('retry') },
    },
  }
  const bar = queueBar({ ...model, commands, getSnapshot: () => state }, undefined, () => calls.push('sent'))
  const host = document.createElement('div')
  host.style.cssText = 'width:' + width + 'px;height:540px;background:#282c34'
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = styles + queueStyles
  shadow.append(style, bar.root)
  document.body.append(host)
  function change(fields: Partial<ComposerState>) {
    state = { ...state, composer: { ...state.composer, ...fields } }
    bar.update(state)
  }
  function show({ status = 'ready', held = false, pending = [], items = [] }: Options) {
    const rows = items.map((item, i): Row => ({
      id: String(i), seq: i + 1, text: '第' + (i + 1) + '句', enqueuedAt: '', state: 'queued', held,
      sender: { kind: 'user' }, ...item,
    }))
    change({ queue: {
      status, error: status === 'error' ? new Error('Request timed out after 60000ms') : null,
      data: { items: rows, byId: new Map(rows.map(item => [item.id, item])), meta: { held } },
      hasOlder: false, loadingOlder: false, pending: new Set(pending),
    } })
  }
  bar.update(state)
  return { calls, change, show, dispose: bar.dispose, accept: () => receipt.resolve(true) }
}
