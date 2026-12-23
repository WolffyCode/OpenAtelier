import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import SessionStore, { foldSurface } from '@deepseek-ai/dsh-session-store'
import * as commandFeedback from '@deepseek-ai/dsh-command-feedback'
import type { FeedbackRecord } from '@deepseek-ai/dsh-command-feedback/types'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'

async function harness() {
  const ctx = new Context()
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SessionStore)
  const plugin = await ctx.plugin(commandFeedback)
  const session = await createLiveSession(ctx, { id: brandString<SessionId>('command-feedback') })
  return { ctx, session, plugin }
}

/** Authoritative feedback payloads in log order. */
function feedbackRecords(session: Session): FeedbackRecord[] {
  return session.snapshotEvents()
    .filter(event => event.type === 'feedback/record')
    .map(event => event.data)
}

it('publishes the exact Gateway namespace and Remote method name while it is loaded', async () => {
  const { ctx, plugin } = await harness()
  const binding = ctx.sessionFeedback.typertRemote
  expect([binding.serviceKey, binding.namespace]).toEqual(['sessionFeedback', 'sessionFeedback'])
  expect(remoteMethods(ctx.sessionFeedback)).toEqual([{ method: 'record', invocation: { kind: 'direct' } }])
  await plugin.dispose()
  expect(ctx.get('sessionFeedback')).toBeUndefined()
})

it('records each remark on the live Session as one event of its own', async () => {
  const { ctx, session } = await harness()
  const recorded = { ok: true, value: { recorded: true } }
  await expect(ctx.sessionFeedback.record({
    sessionId: session.id, text: '  the diff view is unreadable ', category: 'product-interaction',
  })).resolves.toEqual(recorded)
  await expect(ctx.sessionFeedback.record({ sessionId: session.id })).resolves.toEqual(recorded)
  expect(session.snapshotEvents().map(event => event.type)).toEqual(['feedback/record', 'feedback/record'])
  expect(feedbackRecords(session)).toEqual([{ text: 'the diff view is unreadable', category: 'product-interaction' }, {}])
})

it('reports session-not-found for a Session no live owner carries', async () => {
  const { ctx, session } = await harness()
  const missing = brandString<SessionId>('no-such-session')
  await expect(ctx.sessionFeedback.record({ sessionId: missing, text: 'lost' }))
    .resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId: missing } })
  expect(session.snapshotEvents()).toEqual([])
})

it('trims a remark, keeps the rest as written, and records blank text as absent', async () => {
  const { session } = await harness()
  commandFeedback.recordFeedback(session, { text: ' /plan felt SLOW\n\ttwice today ' })
  commandFeedback.recordFeedback(session, { text: ' \n\t ', category: 'service-stability' })
  commandFeedback.recordFeedback(session, {})
  expect(feedbackRecords(session)).toEqual([{ text: '/plan felt SLOW\n\ttwice today' }, { category: 'service-stability' }, {}])
})

it('publishes the fixed category taxonomy in presentation order', () => {
  expect(commandFeedback.FEEDBACK_CATEGORIES).toEqual([
    'task-result', 'instruction-following', 'product-interaction', 'service-stability',
    'resource-cost', 'security-privacy-permission', 'other',
  ])
})

it('keeps every recorded event out of model context and derived history', async () => {
  const { session } = await harness()
  commandFeedback.recordFeedback(session, { text: 'invisible to the model' })
  for (const event of session.snapshotEvents()) {
    expect('surfaceOp' in event).toBe(false)
    expect(session.deriveEventMessage(event)).toBeNull()
  }
  expect(foldSurface(session.snapshotEvents()).nodes).toEqual([])
  expect(session.surface.nodes).toEqual([])
  expect(session.deriveMessages()).toEqual([])
})
