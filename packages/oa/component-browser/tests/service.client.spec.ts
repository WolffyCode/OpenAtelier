// @vitest-environment jsdom
import type { CardId, ComponentId, OpenResult } from '@openatelier/canvas/client/contract'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BrowserOpenOptions, BrowserService, BrowserTabState } from '../src/contract.ts'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { createBrowserService } from '../src/client/service.ts'
import { newHarness, type Harness } from './support/sessions-harness.client.ts'

const ADDRESS_ONE = 'https://example.test/one'
const ADDRESS_TWO = 'https://example.test/two'
const target = { kind: 'https' as const, url: ADDRESS_ONE, title: 'example.test' }

const harnesses: Harness[] = []

afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.dispose()
  vi.restoreAllMocks()
})

interface ServiceHarness {
  readonly canvas: Harness
  readonly service: BrowserService
  /** What the service asked the canvas: the tab's record, and where the tab goes. */
  readonly addTab: Mock<(state: BrowserTabState, options: BrowserOpenOptions) => Promise<OpenResult>>
}

/** `ctx.browser` over a canvas that makes every tab it is asked for. */
function serviceOf(): ServiceHarness {
  const canvas = newHarness('the web page')
  harnesses.push(canvas)
  const addTab = vi.fn(async (state: BrowserTabState, options: BrowserOpenOptions): Promise<OpenResult> => {
    const tabId = canvas.list(state)
    return { status: 'opened', cardId: options.cardId ?? canvas.cardOf(tabId), componentId: tabId }
  })
  return { canvas, addTab, service: createBrowserService({ sessions: canvas.sessions, addTab }) }
}

describe('ctx.browser', () => {
  it('opens a blank tab, and one at an address where it is told', async () => {
    const { canvas, service, addTab } = serviceOf()
    const cardId = brandString<CardId>('the-card')

    const blank = await service.open()
    if (blank.status !== 'opened') throw new Error('the blank tab did not open')
    expect(blank.cardId).toBe(canvas.cardOf(blank.tabId))
    expect(addTab).toHaveBeenCalledExactlyOnceWith(canvas.sessions.blankTab(), {})
    expect(service.getSnapshot(blank.tabId)).toMatchObject({ tabId: blank.tabId, url: undefined, isAttached: false })

    const atAddress = await service.open({ url: ADDRESS_ONE, cardId, userInitiated: false })
    if (atAddress.status !== 'opened') throw new Error('the tab at the address did not open')
    expect(atAddress.cardId).toBe(cardId)
    expect(addTab).toHaveBeenLastCalledWith(
      { entries: [target], index: 0, request: { revision: 1, target }, navigation: { status: 'loading', revision: 1 } },
      { url: ADDRESS_ONE, cardId, userInitiated: false },
    )
    // No page is shown yet; the tab holds the address for the page that comes.
    expect(service.getSnapshot(atAddress.tabId)).toMatchObject({ tabId: atAddress.tabId, url: ADDRESS_ONE, isAttached: false })
  })

  it('refuses an address that breaks the rule, and opens nothing then', async () => {
    const { service, addTab } = serviceOf()
    expect(await service.open({ url: 'javascript:alert(1)' })).toEqual({
      status: 'rejected', reason: { kind: 'address', failure: 'protocol' },
    })
    expect(await service.open({ url: 'https://user:secret@example.com' })).toEqual({
      status: 'rejected', reason: { kind: 'address', failure: 'credentials' },
    })
    expect(addTab).not.toHaveBeenCalled()
  })

  it('reports what the canvas answered when it did not make the tab', async () => {
    const { service, addTab } = serviceOf()
    addTab.mockResolvedValueOnce({ status: 'rejected', reason: 'invalid-target' })

    expect(await service.open({ url: ADDRESS_ONE, cardId: brandString<CardId>('a-closed-card') })).toEqual({
      status: 'rejected', reason: { kind: 'canvas', result: { status: 'rejected', reason: 'invalid-target' } },
    })
  })

  it('drives a tab through the same session its own view reads', async () => {
    const { canvas, service } = serviceOf()
    const opened = await service.open({ url: ADDRESS_ONE })
    if (opened.status !== 'opened') throw new Error('the tab did not open')
    const { tabId } = opened
    const session = canvas.sessions.sessionOf(tabId)
    if (session === undefined) throw new Error('the tab has no session')
    expect(service.getSnapshot(tabId)).toBe(session.getSnapshot())

    expect(service.navigate(tabId, ADDRESS_TWO)).toEqual({ status: 'done' })
    expect(service.getSnapshot(tabId)?.url).toBe(ADDRESS_TWO)
    expect(service.navigate(tabId, 'file:///etc/hosts')).toEqual({ status: 'rejected', reason: 'protocol' })
    expect(service.getSnapshot(tabId)?.addressFailure).toBe('protocol')

    expect(service.goBack(tabId)).toEqual({ status: 'done' })
    expect(service.getSnapshot(tabId)?.url).toBe(ADDRESS_ONE)
    expect(service.goForward(tabId)).toEqual({ status: 'done' })
    expect(service.getSnapshot(tabId)?.url).toBe(ADDRESS_TWO)
    expect(service.reload(tabId)).toEqual({ status: 'done' })
    expect(service.getSnapshot(tabId)?.url).toBe(ADDRESS_TWO)
    expect(service.getSnapshot(tabId)?.addressFailure).toBeUndefined()
  })

  it('answers missing-tab for what is not a browser tab on the canvas', async () => {
    const { canvas, service } = serviceOf()
    const ofAnotherKind = canvas.listOther({ note: 'a tab of another kind' })
    for (const tabId of [brandString<ComponentId>('never-listed'), ofAnotherKind]) {
      expect(service.navigate(tabId, ADDRESS_ONE)).toEqual({ status: 'rejected', reason: 'missing-tab' })
      expect(service.goBack(tabId)).toEqual({ status: 'rejected', reason: 'missing-tab' })
      expect(service.goForward(tabId)).toEqual({ status: 'rejected', reason: 'missing-tab' })
      expect(service.reload(tabId)).toEqual({ status: 'rejected', reason: 'missing-tab' })
      expect(service.getSnapshot(tabId)).toBeUndefined()
    }
  })

  it('is heard of each change of a tab, and of a tab that is not there yet', async () => {
    const { canvas, service } = serviceOf()

    const late = vi.fn()
    const stopLate = service.subscribe(brandString<ComponentId>('later'), late)
    expect(late).not.toHaveBeenCalled()
    canvas.list(new BrowserNavigation().snapshot)
    expect(late).toHaveBeenCalledOnce()
    stopLate()
    canvas.list(new BrowserNavigation().snapshot)
    expect(late).toHaveBeenCalledOnce()

    const opened = await service.open({ url: ADDRESS_ONE })
    if (opened.status !== 'opened') throw new Error('the tab did not open')
    const changes = vi.fn()
    const stop = service.subscribe(opened.tabId, changes)
    expect(changes).not.toHaveBeenCalled()
    service.navigate(opened.tabId, ADDRESS_TWO)
    expect(changes).toHaveBeenCalledOnce()
    stop()
    service.navigate(opened.tabId, ADDRESS_ONE)
    expect(changes).toHaveBeenCalledOnce()
  })
})
