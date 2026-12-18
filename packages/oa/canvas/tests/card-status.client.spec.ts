/** K9 / K7: every tab's and card's state comes from the models, by S7's order, and holds without any card drawn. */
import { describe, expect, it } from 'vitest'
import type { HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { Availability, TabActivity } from '../src/contract.ts'
import { CardStatusModel, connectionOf, judgeTab, mostUrgent, type TabFacts } from '../src/client/card-status.ts'
import { GRID_KIND } from '../src/client/grid-kind.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const CONNECTED: HostLinkStatus = { state: 'connected', since: 0 }

function facts(overrides: Partial<TabFacts>): TabFacts {
  const type = canvasHarness().registry.effective(GRID_KIND)
  return {
    type, storedKind: TEST_NOTE_KIND, isStateValid: true, availability: undefined, activity: undefined, connection: 'connected',
    ...overrides,
  }
}

describe('judgeTab', () => {
  it('says why a tab cannot open: its plugin gone, its state out of date, then what the kind says', () => {
    expect(judgeTab(facts({ type: undefined }))).toEqual({ kind: 'cannot-open', why: { kind: 'no-plugin', plugin: TEST_NOTE_KIND } })
    expect(judgeTab(facts({ isStateValid: false }))).toEqual({ kind: 'cannot-open', why: { kind: 'broken-state' } })
    expect(judgeTab(facts({ availability: { kind: 'missing' } }))).toEqual({ kind: 'cannot-open', why: { kind: 'missing' } })
    const restore = async (): Promise<void> => {}
    expect(judgeTab(facts({ availability: { kind: 'archived', restore }, activity: { kind: 'replied' } })))
      .toEqual({ kind: 'archived', restore })
  })

  it('puts what the kind reports away while its host is offline (S16 三)', () => {
    const running: TabActivity = { kind: 'running', since: 5 }
    expect(judgeTab(facts({ activity: running }))).toEqual(running)
    expect(judgeTab(facts({ activity: running, connection: 'reconnecting' }))).toEqual({ kind: 'offline', connection: 'reconnecting' })
    expect(judgeTab(facts({ activity: { kind: 'approval' }, connection: 'failed' }))).toEqual({ kind: 'offline', connection: 'failed' })
    // A grid tab does not run on a host: it stays as it is.
    expect(judgeTab(facts({ connection: undefined }))).toBeUndefined()
  })
})

describe('a host not reached yet (K9 补)', () => {
  it('reads a link that never got through as starting, given up on at the start or not, and a drop after that as offline', () => {
    expect(connectionOf({ state: 'starting', since: 0 })).toBe('starting')
    expect(connectionOf({ state: 'failed', since: 0, atStart: true })).toBe('starting')
    expect(connectionOf({ state: 'reconnecting', since: 0 })).toBe('reconnecting')
    expect(connectionOf({ state: 'failed', since: 0, atStart: false })).toBe('failed')
    expect(connectionOf({ state: 'connected', since: 0 })).toBe('connected')
    expect(connectionOf(undefined)).toBe('failed')
  })

  it('says connecting before what the kind says, which the window cannot know yet, and never stands for the card', () => {
    expect(judgeTab(facts({ connection: 'starting', availability: { kind: 'missing' }, activity: { kind: 'approval' } })))
      .toEqual({ kind: 'connecting' })
    expect(mostUrgent([{ status: { kind: 'connecting' } }])).toBeUndefined()
    expect(mostUrgent([{ status: { kind: 'connecting' } }, { status: { kind: 'archived', restore: async () => {} } }])?.status.kind)
      .toBe('archived')
  })
})

describe('mostUrgent', () => {
  it('goes 出错、没建成 > 等你批准 > 回了话 > 执行中、正在创建 > 打不开、不在线 > 已归档, first in the strip on a tie', () => {
    const tab = (id: string, status: Parameters<typeof mostUrgent>[0][number]['status']) => ({ id, status })
    const archived = tab('archived', { kind: 'archived', restore: async () => {} })
    const offline = tab('offline', { kind: 'offline', connection: 'reconnecting' })
    const running = tab('running', { kind: 'running', since: 0 })
    const creating = tab('creating', { kind: 'creating' })
    const replied = tab('replied', { kind: 'replied' })
    const approval = tab('approval', { kind: 'approval' })
    const failed = tab('failed', { kind: 'failed' })
    const error = tab('error', { kind: 'error' })
    expect(mostUrgent([archived, offline])?.id).toBe('offline')
    expect(mostUrgent([offline, creating, running])?.id).toBe('creating')
    expect(mostUrgent([running, replied])?.id).toBe('replied')
    expect(mostUrgent([replied, approval])?.id).toBe('approval')
    expect(mostUrgent([approval, failed, error])?.id).toBe('failed')
    // Content still loading has no chip and lights no frame.
    expect(mostUrgent([tab('loading', { kind: 'loading' })])).toBeUndefined()
  })
})

/** A canvas whose note tabs report what a test sets, on a host whose link a test sets. */
function statusHarness() {
  const harness = canvasHarness()
  const activities = new Map<string, ValueSource<TabActivity | undefined>>()
  const availabilities = new Map<string, ValueSource<Availability>>()
  const activityOf = (note: string): ValueSource<TabActivity | undefined> => {
    const source = activities.get(note) ?? new ValueSource<TabActivity | undefined>(undefined)
    activities.set(note, source)
    return source
  }
  const availabilityOf = (note: string): ValueSource<Availability> => {
    const source = availabilities.get(note) ?? new ValueSource<Availability>({ kind: 'ok' })
    availabilities.set(note, source)
    return source
  }
  const unregister = harness.model.registerType(testNoteType({
    status: ({ state }) => activityOf(state.note),
    availability: ({ state }) => availabilityOf(state.note),
  }))
  const link = new ValueSource<HostLinkStatus>(CONNECTED)
  const hostLink: HostLink = { status: link, reconnect: () => {} }
  const statuses = new CardStatusModel({
    records: harness.records, registry: harness.registry, drawn: harness.model.drawn, linkOf: () => hostLink,
  })
  const release = statuses.follow()
  const open = async (notes: readonly string[]) => {
    const [first, ...rest] = notes
    const opened = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: first ?? '' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    const tabs: ComponentId[] = [opened.componentId]
    for (const note of rest) {
      const added = await harness.model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note } }, { userInitiated: false })
      if (added.status !== 'opened') throw new Error('not added')
      tabs.push(added.componentId)
    }
    await settle()
    return { cardId: opened.cardId, tabs }
  }
  return { harness, statuses, release, open, activityOf, availabilityOf, link, unregister }
}

describe('CardStatusModel', () => {
  it('follows what each tab reports, and the card follows its most urgent tab, not the one shown', async () => {
    const { statuses, open, activityOf, release } = statusHarness()
    const { cardId, tabs } = await open(['a', 'b'])
    const [a, b] = tabs as [ComponentId, ComponentId]
    const card = statuses.statusOf(cardId)
    expect(card.getSnapshot()).toBeUndefined()
    activityOf('a').set({ kind: 'running', since: 10 })
    expect(card.getSnapshot()).toEqual({ componentId: a, status: { kind: 'running', since: 10 } })
    activityOf('b').set({ kind: 'approval' })
    expect(card.getSnapshot()).toEqual({ componentId: b, status: { kind: 'approval' } })
    expect(statuses.tabStatusOf(a).getSnapshot()).toEqual({ kind: 'running', since: 10 })
    activityOf('b').set(undefined)
    expect(card.getSnapshot()?.componentId).toBe(a)
    release()
  })

  it('keeps a snapshot while nothing it shows changed', async () => {
    const { statuses, open, activityOf, release } = statusHarness()
    const { cardId } = await open(['a'])
    activityOf('a').set({ kind: 'running', since: 10 })
    const first = statuses.statusOf(cardId).getSnapshot()
    activityOf('a').set({ kind: 'running', since: 10 })
    expect(statuses.statusOf(cardId).getSnapshot()).toBe(first)
    expect(statuses.statusOf(cardId)).toBe(statuses.statusOf(cardId))
    release()
  })

  it('lets a closed card\'s source go, and a reopened card follows its tabs again (审查 5.5)', async () => {
    const { harness, statuses, open, activityOf, release } = statusHarness()
    const { cardId } = await open(['a'])
    const whileOpen = statuses.statusOf(cardId)
    expect(statuses.statusOf(cardId)).toBe(whileOpen)
    await harness.model.close(cardId)
    await settle()
    // Kept no longer: asked again, it is a new one.
    expect(statuses.statusOf(cardId)).not.toBe(whileOpen)
    await harness.model.reopenCard(cardId)
    await settle()
    activityOf('a').set({ kind: 'approval' })
    expect(statuses.statusOf(cardId).getSnapshot()?.status).toEqual({ kind: 'approval' })
    release()
  })

  it('says offline while the host link is not connected, and comes back as it was', async () => {
    const { statuses, open, activityOf, link, release } = statusHarness()
    const { cardId } = await open(['a'])
    activityOf('a').set({ kind: 'approval' })
    link.set({ state: 'reconnecting', since: 1 })
    expect(statuses.statusOf(cardId).getSnapshot()?.status).toEqual({ kind: 'offline', connection: 'reconnecting' })
    link.set({ state: 'failed', since: 1, atStart: false })
    expect(statuses.statusOf(cardId).getSnapshot()?.status).toEqual({ kind: 'offline', connection: 'failed' })
    link.set(CONNECTED)
    expect(statuses.statusOf(cardId).getSnapshot()?.status).toEqual({ kind: 'approval' })
    release()
  })

  it('says a tab cannot open once its plugin is gone, and what the kind says of its content', async () => {
    const { statuses, open, availabilityOf, unregister, release } = statusHarness()
    const { cardId, tabs } = await open(['a'])
    availabilityOf('a').set({ kind: 'missing' })
    expect(statuses.tabStatusOf(tabs[0]!).getSnapshot()).toEqual({ kind: 'cannot-open', why: { kind: 'missing' } })
    const restore = async (): Promise<void> => {}
    availabilityOf('a').set({ kind: 'archived', restore })
    expect(statuses.statusOf(cardId).getSnapshot()?.status).toEqual({ kind: 'archived', restore })
    unregister()
    expect(statuses.statusOf(cardId).getSnapshot()?.status)
      .toEqual({ kind: 'cannot-open', why: { kind: 'no-plugin', plugin: TEST_NOTE_KIND } })
    release()
  })

  it('drops a closed card and its tabs', async () => {
    const { harness, statuses, open, activityOf, release } = statusHarness()
    const { cardId } = await open(['a'])
    activityOf('a').set({ kind: 'error' })
    expect(statuses.statusOf(cardId).getSnapshot()?.status.kind).toBe('error')
    await harness.model.close(cardId)
    await settle()
    expect(statuses.statusOf(cardId).getSnapshot()).toBeUndefined()
    release()
  })
})
