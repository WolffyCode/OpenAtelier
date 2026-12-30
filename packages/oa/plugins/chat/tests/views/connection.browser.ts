import { methods, type AgentMessageReceipt } from '@openatelier/contracts-backend'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { createChatModel, type ChatModel } from '../../src/client/model/index.ts'
import { mountChatContent } from '../../src/client/views/index.ts'
import { answer, fixture, prompt, providers, target } from '../model/fixtures.ts'

export async function open() {
  const f = fixture()
  const life = new AbortController()
  const model = createChatModel({ target, text: '还没发出的草稿' })
  await model.connect(f.api, life.signal)
  const feed = f.feeds[0]!
  feed.snapshot()
  await new Promise(resolve => setTimeout(resolve))
  feed.live(1, prompt('first', '继续上次的讨论。'))
  feed.live(2, answer('好，我们接着看。'))
  await new Promise(resolve => setTimeout(resolve))
  const root = document.createElement('div')
  root.style.cssText = 'width:480px;height:360px;background:#1e2127'
  document.body.append(root)
  let retries = 0
  mountChatContent(root, model, { onReconnect() { retries++ }, onRead() {} })
  life.abort({ name: 'Error', code: 'oa:error.disconnected', message: '连接断了' })
  return {
    expire() { model.reportConnectionFailure({ name: 'Error', code: 'oa:error.unauthorized', message: 'Authentication required' }) },
    retries: () => retries,
  }
}

/** A draft whose chosen provider cannot run while another one can. */
export async function brokenProvider() {
  const entries = [{ provider: 'broken', label: '甲家', enabled: true, status: 'error' as const, error: '找不到命令' }, ...providers.entries]
  const f = fixture({ [methods.providers]: async () => ({ ...providers, entries }) })
  const model = createChatModel({ provider: 'broken' })
  await model.connect(f.api)
  const root = document.createElement('div')
  root.style.cssText = 'width:480px;height:360px;background:#1e2127'
  document.body.append(root)
  mountChatContent(root, model, { onReconnect() {}, onRead() {} })
}

/** Two simultaneously visible tabs, with a replacement renderer on the first during delivery. */
export async function twoCards() {
  const receipt = Promise.withResolvers<AgentMessageReceipt>()
  const sends: unknown[][] = []
  const f = fixture({ [methods.send]: (...args) => { sends.push(args); return receipt.promise } })
  const cards = ['one', 'two'].map(id => ({ id, kind: 'oa:chat' as const, target }))
  const pool = new Sessions({
    api: f.api, connection: { online: true, subscribe(listener) { void listener(true); return () => {} }, reconnect() {} },
    events: { close() {}, patch() {}, async saved() {}, status() {} },
  })
  pool.reconcile(cards)
  await new Promise(resolve => setTimeout(resolve))
  const feed = f.feeds[0]!
  feed.snapshot()
  const views = cards.map((tab) => {
    const root = document.createElement('div')
    root.style.cssText = 'width:480px;height:360px;background:#1e2127'
    document.body.append(root)
    const model = pool.model(tab)!
    const official = () => mountChatContent(root, model, { onReconnect() {}, onRead() {} })
    let view: { dispose(): void } = official()
    return {
      replace() {
        view.dispose()
        const stop = alternate(root, model)
        view = { dispose: stop }
      },
      restore() {
        view.dispose()
        view = official()
      },
    }
  })
  return {
    replace() { views[0]!.replace() },
    restore() { views[0]!.restore() },
    drop() { feed.next.reject({ code: 'oa:error.offline', message: 'Reader ended' }) },
    deliver() { receipt.resolve({ messageId: 'one', deliveryStatus: 'queued', guidance: 'wait' }) },
    async resume() {
      const live = f.feeds[1]!
      live.snapshot()
      await new Promise(resolve => setTimeout(resolve))
      live.live(1, answer('两张卡都收到了'))
    },
    counts: () => ({ sends, watches: f.feeds.length, creates: f.creates.length }),
  }
}

function alternate(root: HTMLElement, model: Pick<ChatModel, 'getSnapshot' | 'subscribe'>) {
  const output = document.createElement('output')
  root.append(output)
  const draw = () => {
    const { composer } = model.getSnapshot()
    output.textContent = composer.receipt?.messageId ?? composer.kept[0]?.text ?? null
  }
  draw()
  const stop = model.subscribe(draw)
  return () => { stop(); output.remove() }
}
