/** Both kinds of disconnection exercised through the backend's subscription and fetch calls. */
import { createFakeBackend, timelinePage, timelineRow } from '@openatelier/backend-client/testing'
import type { BackendCalls } from '@openatelier/backend-contract'
import { expect, it } from 'vitest'
import { TimelineSync } from '../src/client/timeline-sync/sync.ts'

const agentId = 'agent-1'
const first = { type: 'user_message', text: 'go' } as const
const thinking = { type: 'reasoning', text: 'thinking' } as const
const reply = { type: 'assistant_message', text: 'done' } as const
const afterTwo = { epoch: 'epoch-1', seq: 2 }

type Subscription = ReturnType<BackendCalls['timeline.watch']>

function readNext(sync: TimelineSync, subscription: Subscription) {
  const iterator = subscription[Symbol.asyncIterator]()
  return async () => {
    const item = await iterator.next()
    if (item.done) throw new Error('Unexpected end of timeline')
    return sync.watch(item.value)
  }
}

async function start() {
  const fake = createFakeBackend()
  const { timeline } = fake.backend.host(fake.hostId)
  fake.answerWatch('timeline.watch', agentIds => ({
    agentIds, requestId: 'request', subscriptionId: 'sub', timelines: { [agentId]: 'behind' as const },
  }))
  fake.answer('timeline.fetch', () => timelinePage([first]))
  const sync = new TimelineSync(agentId)
  const subscription = sync.open(timeline)
  const next = readNext(sync, subscription)
  const tail = await next()
  if (!tail) throw new Error('Missing initial tail read')
  sync.accept(tail, await timeline.fetch(agentId, tail))
  const watch = fake.watches('timeline.watch')[0]
  if (!watch) throw new Error('Missing timeline subscription')
  watch.update(timelineRow(thinking, 2))
  await next()
  fake.answer('timeline.fetch', () => timelinePage([reply], {
    direction: 'after', window: { minSeq: 3, maxSeq: 3, nextSeq: 4 },
  }))
  return { fake, timeline, sync, subscription, watch, next }
}

it('resumes on the restored snapshot and counts a reply delivered both live and in history once', async () => {
  const { fake, timeline, sync, subscription, watch, next } = await start()
  try {
    fake.losePaseo()
    fake.restorePaseo()
    const after = await next()
    if (!after) throw new Error('Missing resume read')
    const page = timeline.fetch(agentId, after)
    watch.update(timelineRow(reply, 3))
    await next()
    expect(sync.accept(after, await page)).toBeUndefined()
    expect(fake.watches('timeline.watch')).toHaveLength(1)
    expect(fake.requests('timeline.fetch').map(request => request.args[1])).toMatchObject([
      { direction: 'tail' }, { direction: 'after', cursor: afterTwo },
    ])
    expect(sync.entries.map(row => row.item)).toEqual([first, thinking, reply])
  } finally {
    subscription.dispose()
  }
})

it('opens a failed subscription with the latest live cursor before fetching the missed reply', async () => {
  const { fake, timeline, sync, watch, next } = await start()
  fake.loseBackend()
  await expect(next()).rejects.toMatchObject({ code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
  expect(watch.isOpen).toBe(false)
  const reopened = sync.open(timeline)
  try {
    expect(fake.watches('timeline.watch')[1]?.args).toEqual([[agentId], { cursors: { [agentId]: afterTwo } }])
    const after = await readNext(sync, reopened)()
    if (!after) throw new Error('Missing recovery read')
    expect(after).toMatchObject({ direction: 'after', cursor: afterTwo })
    sync.accept(after, await timeline.fetch(agentId, after))
    expect(sync.entries.map(row => row.item)).toEqual([first, thinking, reply])
    expect(sync.cursor).toEqual({ epoch: 'epoch-1', seq: 3 })
  } finally {
    reopened.dispose()
  }
})
