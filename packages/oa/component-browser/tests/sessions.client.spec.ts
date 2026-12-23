// @vitest-environment jsdom
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserTabState } from '../src/contract.ts'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { browserAddressCheckpoint } from '../src/client/kernel/BrowserPersistence.ts'
import type { BrowserSession } from '../src/client/sessions.ts'
import { newHarness, type Harness } from './support/sessions-harness.client.ts'

const ADDRESS_ONE = 'https://example.test/one'
const ADDRESS_TWO = 'https://example.test/two'
/** What the web page calls a site: its host name, as a cross-origin page's own title cannot be read. */
const WEB_TITLE = 'example.test'
/** The origin the sessions take for the application document. */
const APP_ORIGIN = 'https://app.example'

const target = (address: string, title = WEB_TITLE) => ({ kind: 'https' as const, url: address, title })
const blank = (): BrowserTabState => new BrowserNavigation().snapshot

const harnesses: Harness[] = []

afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.dispose()
  vi.restoreAllMocks()
})

function harnessOf(carrier: string): Harness {
  const harness = newHarness(carrier)
  harnesses.push(harness)
  return harness
}

function sessionOf(harness: Harness, tabId: ComponentId): BrowserSession {
  const session = harness.sessions.sessionOf(tabId)
  if (session === undefined) throw new Error('the tab has no session')
  return session
}

/** The address the tab's page was asked for; fails the test if it was asked none. */
async function addressShown(harness: Harness): Promise<string> {
  await vi.waitFor(() => {
    if (harness.carrier.addressOf(harness.host) === null) throw new Error('the page was asked no address')
  })
  return harness.carrier.addressOf(harness.host) ?? ''
}

describe.each(['the web page', 'the desktop app'])('a browser session on %s', (carrier) => {
  const isDesktop = carrier === 'the desktop app'

  it('shows its page from the body that mounts it, and lets the page go when the body is gone', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    expect(session.getSnapshot().isAttached).toBe(false)
    expect(h.carrier.embedOf(h.host)).toBeNull()

    const body = h.attach(tabId)
    expect(session.getSnapshot().isAttached).toBe(true)
    expect(session.navigate(ADDRESS_ONE)).toEqual({ status: 'done' })
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
    expect(h.carrier.embedOf(h.host)).not.toBeNull()

    body.abort()
    expect(session.getSnapshot().isAttached).toBe(false)
    await h.carrier.expectReleased(h.host)
  })

  it('loads at once the request a tab was opened with, which no load has answered', async () => {
    const h = harnessOf(carrier)
    const begun = h.sessions.addressTab(ADDRESS_ONE)
    if ('failure' in begun) throw new Error('the address was refused')
    expect(begun.navigation).toEqual({ status: 'loading', revision: 1 })

    const tabId = h.list(begun)
    h.attach(tabId)
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
    expect(sessionOf(h, tabId).getSnapshot()).toMatchObject({ isAttached: true, url: ADDRESS_ONE })
    expect(sessionOf(h, tabId).getSnapshot().restoreTarget).toBeUndefined()
  })

  it('offers an address read back from disk, and loads it only when asked', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(browserAddressCheckpoint(target(ADDRESS_ONE, 'Saved page'), 2))
    const session = sessionOf(h, tabId)

    h.attach(tabId)
    await h.carrier.settled()
    expect(h.carrier.addressOf(h.host)).toBeNull()
    expect(session.getSnapshot()).toMatchObject({
      isAttached: true, url: undefined, restoreTarget: { url: ADDRESS_ONE, title: 'Saved page' },
    })

    session.restore()
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
    expect(session.getSnapshot().restoreTarget).toBeUndefined()
  })

  it('loads the address again by itself when this window showed the tab earlier in the run', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)

    h.attach(tabId)
    session.navigate(ADDRESS_ONE)
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    h.attach(tabId).abort()
    expect(session.getSnapshot().isAttached).toBe(false)
    await h.carrier.expectReleased(h.host)

    h.attach(tabId)
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
    expect(session.getSnapshot()).toMatchObject({ isAttached: true, url: ADDRESS_ONE, restoreTarget: undefined })
  })

  it('owns the four navigation commands', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.attach(tabId)

    expect(session.navigate(ADDRESS_ONE)).toEqual({ status: 'done' })
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_ONE, canGoBack: false, canGoForward: false, isLoading: false })
    expect(session.goBack()).toEqual({ status: 'rejected', reason: 'unavailable' })
    expect(session.goForward()).toEqual({ status: 'rejected', reason: 'unavailable' })

    session.navigate(ADDRESS_TWO)
    await h.carrier.arrive(h.host, ADDRESS_TWO, 'Two')
    expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_TWO, canGoBack: true, canGoForward: false })

    expect(session.goBack()).toEqual({ status: 'done' })
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_ONE, canGoForward: true })

    expect(session.goForward()).toEqual({ status: 'done' })
    await h.carrier.arrive(h.host, ADDRESS_TWO, 'Two')
    expect(session.getSnapshot().url).toBe(ADDRESS_TWO)

    expect(session.reload()).toEqual({ status: 'done' })
    await h.carrier.arrive(h.host, ADDRESS_TWO, 'Two again')
    expect(session.getSnapshot().url).toBe(ADDRESS_TWO)
  })

  it('keeps a command asked while no page was shown, and carries it out when a page comes back', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)

    expect(session.navigate(ADDRESS_ONE)).toEqual({ status: 'done' })
    expect(session.getSnapshot()).toMatchObject({ isAttached: false, url: ADDRESS_ONE })
    expect(h.setState).not.toHaveBeenCalled()
    expect(session.goBack()).toEqual({ status: 'rejected', reason: 'unavailable' })

    session.navigate(ADDRESS_TWO)
    expect(session.getSnapshot().url).toBe(ADDRESS_TWO)
    expect(session.goBack()).toEqual({ status: 'done' })
    expect(session.getSnapshot().url).toBe(ADDRESS_ONE)

    // Asked to load again, the tab keeps where it is: it does not go back to the address it was opened with.
    expect(session.reload()).toEqual({ status: 'done' })
    expect(session.getSnapshot().url).toBe(ADDRESS_ONE)

    h.attach(tabId)
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
  })

  it('refuses to load again a blank tab, shown or not: it has no address', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)

    expect(session.reload()).toEqual({ status: 'rejected', reason: 'unavailable' })

    h.attach(tabId)
    expect(session.reload()).toEqual({ status: 'rejected', reason: 'unavailable' })
    expect(session.getSnapshot()).toMatchObject({ url: undefined, isLoading: false, isAttached: true })
  })

  it('refuses an address by the rule, keeps the reason, and clears it at the next command', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.attach(tabId)

    expect(session.navigate('javascript:alert(1)')).toEqual({ status: 'rejected', reason: 'protocol' })
    expect(session.getSnapshot().addressFailure).toBe('protocol')
    expect(session.navigate(` ${APP_ORIGIN}/inside `)).toEqual({ status: 'rejected', reason: 'application-origin' })
    await h.carrier.settled()
    expect(h.carrier.addressOf(h.host)).toBeNull()

    expect(session.navigate(ADDRESS_ONE)).toEqual({ status: 'done' })
    expect(session.getSnapshot().addressFailure).toBeUndefined()
  })

  it('publishes what the page reports: its address, its title, its loading and its failures', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.attach(tabId)

    session.navigate(ADDRESS_ONE)
    expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_ONE, isLoading: true, address: 'requested' })
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'The page')
    expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_ONE, isLoading: false, error: undefined })
    // The desktop app reads the page's own title; the web page only its host name.
    expect(session.getSnapshot().title).toBe(isDesktop ? 'The page' : WEB_TITLE)

    await h.carrier.fail(h.host)
    expect(session.getSnapshot()).toMatchObject({ isLoading: false })
    expect(session.getSnapshot().error).toBeDefined()
    if (isDesktop) expect(session.getSnapshot().error).toEqual({
      kind: 'network', code: -105, name: 'ERR_NAME_NOT_RESOLVED', url: 'https://example.test/',
    })

    session.navigate(ADDRESS_TWO)
    await h.carrier.arrive(h.host, ADDRESS_TWO, 'Two')
    expect(session.getSnapshot().error).toBeUndefined()

    await h.carrier.moveOn(h.host)
    if (isDesktop) {
      // The desktop app follows the page: it reads where the page went.
      expect(session.getSnapshot()).toMatchObject({ url: 'https://elsewhere.test/moved', title: 'Elsewhere', address: 'observed' })
    } else {
      // The web page cannot read where the page went: it says so and keeps the address last asked for.
      expect(session.getSnapshot()).toMatchObject({ url: ADDRESS_TWO, address: 'unknown', isLoading: false })
    }
  })

  it('hands its record to the canvas through the mounted body', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    const blankRecord = blank()

    h.attach(tabId)
    await vi.waitFor(() => { expect(h.setState).toHaveBeenCalledExactlyOnceWith(blankRecord) })

    session.navigate(ADDRESS_ONE)
    await vi.waitFor(() => { expect(h.setState).toHaveBeenCalledTimes(2) })
    const asked = h.setState.mock.calls.at(-1)?.[0]
    expect(asked?.entries.map(entry => entry.url)).toEqual([ADDRESS_ONE])
    // The web page reports the request and waits for the load; the desktop app keeps the address at once.
    expect(asked?.navigation.status).toBe(isDesktop ? 'known' : 'loading')

    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    await vi.waitFor(() => {
      expect(h.setState.mock.calls.at(-1)?.[0]?.navigation.status).toBe('known')
    })
    const loaded = h.setState.mock.calls.at(-1)?.[0]
    expect(loaded?.entries.map(entry => entry.url)).toEqual([ADDRESS_ONE])
  })

  it('goes on when the canvas does not take its record, and keeps that record for the next body', async () => {
    const h = harnessOf(carrier)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'outbox-full' })

    h.attach(tabId)
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledOnce() })
    expect(String(warn.mock.calls[0]?.[0])).toContain('outbox-full')
    expect(session.getSnapshot().isAttached).toBe(true)

    session.navigate(ADDRESS_ONE)
    await vi.waitFor(() => { expect(h.setState).toHaveBeenCalledTimes(2) })
    h.attach(tabId).abort()
    h.attach(tabId)
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
  })

  it('does not break when saving its record throws', async () => {
    const h = harnessOf(carrier)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.setState.mockRejectedValueOnce(new Error('the canvas went away'))
    h.attach(tabId)

    await vi.waitFor(() => { expect(error).toHaveBeenCalledOnce() })
    expect(session.navigate(ADDRESS_ONE)).toEqual({ status: 'done' })
    expect(await addressShown(h)).toBe(ADDRESS_ONE)
  })

  it('forwards the address a guest page asked for, under the rule of the address bar', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.attach(tabId)
    session.navigate(ADDRESS_ONE)
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    const page = h.pageOptions.at(-1)
    if (page === undefined) throw new Error('no page was made')

    page.openRequested('file:/secret')
    expect(h.openRequested).not.toHaveBeenCalled()
    expect(session.getSnapshot().addressFailure).toBe('protocol')

    page.openRequested('https://new.example/path')
    expect(h.openRequested).toHaveBeenCalledExactlyOnceWith(tabId, 'https://new.example/path')
  })

  it('answers nothing once its tab is gone, and its page is gone with it', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    h.attach(tabId)
    session.navigate(ADDRESS_ONE)
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')

    h.unlist(tabId)
    expect(h.sessions.sessionOf(tabId)).toBeUndefined()
    await h.carrier.expectReleased(h.host)
    expect(session.navigate(ADDRESS_TWO)).toEqual({ status: 'rejected', reason: 'missing-tab' })
    expect(session.goBack()).toEqual({ status: 'rejected', reason: 'missing-tab' })
    expect(session.reload()).toEqual({ status: 'rejected', reason: 'missing-tab' })
  })

  it('tells its subscribers of each change, and only of changes', async () => {
    const h = harnessOf(carrier)
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)
    const listener = vi.fn()
    const stop = session.subscribe(listener)

    h.attach(tabId)
    const afterMount = listener.mock.calls.length
    session.navigate(ADDRESS_ONE)
    expect(listener.mock.calls.length).toBeGreaterThan(afterMount)
    await h.carrier.arrive(h.host, ADDRESS_ONE, 'One')
    const afterLoad = listener.mock.calls.length
    session.navigate('javascript:alert(1)')
    expect(listener.mock.calls.length).toBeGreaterThan(afterLoad)

    const afterRefusal = listener.mock.calls.length
    await h.carrier.settled()
    expect(listener).toHaveBeenCalledTimes(afterRefusal)
    expect(session.getSnapshot()).toBe(session.getSnapshot())

    stop()
    session.navigate(ADDRESS_TWO)
    expect(listener).toHaveBeenCalledTimes(afterRefusal)
  })
})

describe('the sessions of a canvas', () => {
  it('has no session for what is not a browser tab on the canvas', () => {
    const h = harnessOf('the web page')
    expect(h.sessions.sessionOf(brandString<ComponentId>('never-listed'))).toBeUndefined()

    const ofAnotherKind = h.listOther({ note: 'a tab of another kind' })
    const broken = h.listOther({ entries: 'not a navigation record' })
    expect(h.sessions.sessionOf(ofAnotherKind)).toBeUndefined()
    expect(h.sessions.sessionOf(broken)).toBeUndefined()

    for (const tabId of [ofAnotherKind, broken]) {
      const detach = h.sessions.attach(tabId, {
        viewportId: h.host.id, signal: new AbortController().signal, setState: h.setState,
      })
      expect(detach).toBeInstanceOf(Function)
    }
    expect(h.carrier.embedOf(h.host)).toBeNull()
    expect(h.pageOptions).toEqual([])
  })

  it('takes the record the canvas has when a body mounts, unless this window holds one the canvas has not taken', async () => {
    const h = harnessOf('the web page')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.setState.mockResolvedValue({ status: 'rejected', reason: 'refused' })
    const tabId = h.list(blank())
    const session = sessionOf(h, tabId)

    // Another window loaded the tab meanwhile: the canvas knows more than this session was made with.
    h.replaceRecord(tabId, browserAddressCheckpoint(target(ADDRESS_ONE, 'Saved elsewhere'), 3))
    const body = h.attach(tabId)
    expect(session.getSnapshot().restoreTarget?.url).toBe(ADDRESS_ONE)
    body.abort()

    // This window asked for an address the canvas did not take: its own record stands.
    session.navigate(ADDRESS_TWO)
    h.replaceRecord(tabId, browserAddressCheckpoint(target(ADDRESS_ONE, 'Saved elsewhere'), 4))
    h.attach(tabId)
    expect(await addressShown(h)).toBe(ADDRESS_TWO)
  })

  it('gives a blank tab and a tab at an address their records', () => {
    const h = harnessOf('the web page')
    // Strict: the record is JSON, so what the tab has not asked for is no key at all.
    expect(h.sessions.blankTab()).toStrictEqual({ entries: [], index: -1, navigation: { status: 'empty' } })

    const one = target(ADDRESS_ONE)
    expect(h.sessions.addressTab(ADDRESS_ONE)).toEqual({
      entries: [one], index: 0, request: { revision: 1, target: one }, navigation: { status: 'loading', revision: 1 },
    })
    expect(h.sessions.addressTab('javascript:alert(1)')).toEqual({ failure: 'protocol' })
    expect(h.sessions.addressTab('https://user:secret@example.com')).toEqual({ failure: 'credentials' })
    expect(h.sessions.addressTab(`${APP_ORIGIN}/inside`)).toEqual({ failure: 'application-origin' })
    expect(h.sessions.addressTab('   ')).toEqual({ failure: 'empty' })
  })

  it('names a tab after where its session knows it is, before the canvas is told', () => {
    const h = harnessOf('the web page')
    const tabId = h.list(blank())
    const title = h.sessions.titleOf(tabId)
    const listener = vi.fn()
    const stop = title.subscribe(listener)
    expect(title.getSnapshot()).toBe('')

    // Asked for an address while no body shows it: the canvas learns of it only once a body does, the title at once.
    sessionOf(h, tabId).navigate(ADDRESS_ONE)
    expect(h.carrier.embedOf(h.host)).toBeNull()
    expect(title.getSnapshot()).toBe(WEB_TITLE)
    expect(listener).toHaveBeenCalledOnce()

    h.unlist(tabId)
    expect(title.getSnapshot()).toBe('')
    stop()
  })

  it('names a tab after the address it offers from an earlier run, until its page is there', async () => {
    const h = harnessOf('the web page')
    const tabId = h.list(browserAddressCheckpoint(target(ADDRESS_ONE, 'Saved page'), 2))
    const title = h.sessions.titleOf(tabId)
    expect(title.getSnapshot()).toBe('Saved page')

    // Its body is there and offers the address, loading nothing: the tab is still named after it.
    h.attach(tabId)
    expect(sessionOf(h, tabId).getSnapshot()).toMatchObject({ isAttached: true, url: undefined })
    expect(title.getSnapshot()).toBe('Saved page')

    // The page moves to another address: the tab takes that one's name.
    sessionOf(h, tabId).navigate(ADDRESS_TWO)
    await addressShown(h)
    expect(title.getSnapshot()).toBe(WEB_TITLE)
  })

  it('hears of the canvas list changing', () => {
    const h = harnessOf('the web page')
    const listener = vi.fn()
    const stop = h.sessions.follow(listener)

    const tabId = h.list(blank())
    expect(listener).toHaveBeenCalledOnce()
    h.unlist(tabId)
    expect(listener).toHaveBeenCalledTimes(2)

    stop()
    h.list(blank())
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
