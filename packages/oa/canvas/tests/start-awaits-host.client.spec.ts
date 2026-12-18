/** S7 正在创建 (负责人 12-18): a tab whose making fails while its host is cut off waits on it, and is made once it is back. */
import { describe, expect, it } from 'vitest'
import type { HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { ValueSource } from '../src/client/observable.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const CONNECTED: HostLinkStatus = { state: 'connected', since: 0 }

/** A canvas on a host whose link a test sets, and a note whose init fails until told to succeed. */
function waitingHarness() {
  const status = new ValueSource<HostLinkStatus>(CONNECTED)
  const link: HostLink = { status, reconnect: () => {} }
  const harness = canvasHarness({ linkOf: () => link })
  harness.model.registerType(testNoteType())
  const release = harness.model.followHostLinks()
  let isUp = false
  const init = (): Promise<{ note: string }> => isUp ? Promise.resolve({ note: 'made' }) : Promise.reject(new Error('host down'))
  const create = async () => {
    void harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init }, userInitiated: false }).catch(() => {})
    await settle()
    const card = harness.model.drawn.getSnapshot().at(-1)
    const tab = card?.tabs[0]
    if (tab?.kind !== 'placeholder') throw new Error('no tab being made')
    return { card, tab }
  }
  const comeBack = () => { isUp = true }
  return { harness, status, release, create, comeBack }
}

describe('a tab made while its host is cut off', () => {
  it('stays being made while the host reconnects, and is made once it is back', async () => {
    const { harness, status, release, create, comeBack } = waitingHarness()
    status.set({ state: 'reconnecting', since: 1 })
    const { tab } = await create()
    expect(tab.failed).toBe(false)
    expect(harness.model.hasFailedStart(tab.placeholder.id)).toBe(false)
    comeBack()
    status.set({ state: 'connected', since: 2 })
    await settle()
    await settle()
    const made = harness.model.drawn.getSnapshot()[0]?.tabs[0]
    expect(made?.kind).toBe('component')
    expect(made?.kind === 'component' ? made.record.state : undefined).toEqual({ note: 'made' })
    release()
  })

  it('fails once the host cannot be reached, and stops waiting when its tab is closed', async () => {
    const { harness, status, release, create } = waitingHarness()
    status.set({ state: 'reconnecting', since: 1 })
    const { tab } = await create()
    status.set({ state: 'failed', since: 1, atStart: false })
    expect(harness.model.hasFailedStart(tab.placeholder.id)).toBe(true)
    status.set({ state: 'reconnecting', since: 2 })
    const second = await create()
    expect(harness.model.hasFailedStart(second.tab.placeholder.id)).toBe(false)
    await harness.model.close(second.tab.placeholder.id)
    await settle()
    status.set({ state: 'connected', since: 3 })
    await settle()
    expect(harness.model.drawn.getSnapshot().flatMap(card => card.tabs).map(drawn => drawn.kind)).not.toContain('component')
    release()
  })

  it('fails at once while the host is connected, as before', async () => {
    const { harness, release, create } = waitingHarness()
    const { tab } = await create()
    expect(harness.model.hasFailedStart(tab.placeholder.id)).toBe(true)
    release()
  })
})
