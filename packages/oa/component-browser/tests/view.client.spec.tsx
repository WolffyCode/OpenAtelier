// @vitest-environment jsdom
import type { CanvasComponentInfo, ComponentId, FocusRequest } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { HostObservable, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BrowserKind, BrowserTabState } from '../src/contract.ts'
import { BROWSER_KIND } from '../src/contract.ts'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { browserAddressCheckpoint } from '../src/client/kernel/BrowserPersistence.ts'
import { WEB_BROWSER_SANDBOX } from '../src/client/kernel/IframePresentation.ts'
import { zh } from '../src/client/locales.ts'
import { BrowserTab } from '../src/client/view/BrowserTab.tsx'
import { newHarness, type Harness } from './support/sessions-harness.client.ts'

const ADDRESS_ONE = 'https://example.test/one'
const ADDRESS_TWO = 'https://example.test/two'
/**
 * DSH's rule for the page's iframe, written out here once: the attribute the kernel puts on a real iframe must be exactly
 * this, whatever the constant is called.
 */
const DSH_SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox'
const ALWAYS: HostObservable<boolean> = { getSnapshot: () => true, subscribe: () => () => {} }
const messages: Readonly<Record<string, string>> = zh
const inChinese = (): string => 'zh'
const blank = (): BrowserTabState => new BrowserNavigation().snapshot

const t: TranslateNS<'oaBrowser'> = (key, params) => {
  const template = messages[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
}

interface Mounted {
  readonly view: RenderResult
  readonly container: HTMLElement
  readonly focusRequest: ValueSource<FocusRequest>
  readonly claimFocus: Mock<() => void>
  readonly focusTaken: Mock<(seq: number) => void>
}

/** Mount the body of a tab as the canvas does: the tab's info, and the actions only a mounted body holds. */
function mountTab(harness: Harness, tabId: ComponentId, record: BrowserTabState): Mounted {
  const lifetime = new AbortController()
  const focusRequest = new ValueSource<FocusRequest>({ seq: 0, taken: 0 })
  const claimFocus = vi.fn<() => void>()
  const focusTaken = vi.fn<(seq: number) => void>()
  const info: CanvasComponentInfo<BrowserKind> = {
    component: {
      id: tabId,
      cardId: harness.cardOf(tabId),
      kind: BROWSER_KIND,
      hostId: undefined,
      state: record,
      selected: ALWAYS,
      visible: ALWAYS,
      viewed: ALWAYS,
      focused: ALWAYS,
      focusRequest,
      signal: lifetime.signal,
    },
    actions: {
      setState: next => harness.setState(next),
      close: async () => true,
      claimFocus,
      focusTaken,
    },
  }
  const view = render(<BrowserTab useComponentInfo={useInfoOf(info)} t={t} sessions={harness.sessions} language={inChinese} />)
  return { view, container: view.container, focusRequest, claimFocus, focusTaken }
}

/**
 * The canvas's hook for the body, answering the one tab the test mounted. The hook is generic only so that a body can
 * name its kind, and the body mounted here is a browser tab.
 */
function useInfoOf(info: CanvasComponentInfo<BrowserKind>): ComponentProps<typeof BrowserTab>['useComponentInfo'] {
  return (() => info) as ComponentProps<typeof BrowserTab>['useComponentInfo']
}

function addressBar(mounted: Mounted): HTMLInputElement {
  const input = mounted.container.querySelector('input')
  if (!(input instanceof HTMLInputElement)) throw new Error('the body shows no address bar')
  return input
}

function toolbarButton(mounted: Mounted, name: string): HTMLButtonElement {
  const button = mounted.view.getByRole('button', { name })
  if (!(button instanceof HTMLButtonElement)) throw new Error(`no toolbar button named ${name}`)
  return button
}

/** Type an address and press Enter, as a person does. */
function enter(mounted: Mounted, address: string): void {
  fireEvent.change(addressBar(mounted), { target: { value: address } })
  fireEvent.submit(mounted.container.querySelector('form')!)
}

async function settle(run: () => Promise<void>): Promise<void> {
  await act(async () => { await run() })
}

/** The address the tab's page was asked for; fails the test if it was asked none. */
async function addressShown(harness: Harness, mounted: Mounted): Promise<string> {
  let address: string | null = null
  await act(async () => {
    await vi.waitFor(() => {
      address = harness.carrier.addressOf(mounted.container)
      if (address === null) throw new Error('the page was asked no address')
    })
  })
  return address ?? ''
}

const harnesses: Harness[] = []

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const harness of harnesses.splice(0)) void harness.dispose()
})

function harnessOf(): Harness {
  const harness = newHarness('the web page')
  harnesses.push(harness)
  return harness
}

describe('the body of a browser tab', () => {
  it('is blank: it says to enter an address, and shows no page until one is given', () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    // The mark the window suites find a browser tab by, as the other components mark theirs.
    expect(mounted.container.querySelector('[data-oa-browser]')).toBe(mounted.container.firstElementChild)
    expect(mounted.view.getByText(zh.start)).toBeDefined()
    expect(addressBar(mounted).value).toBe('')
    expect(mounted.container.querySelector('iframe')).toBeNull()
    expect(toolbarButton(mounted, zh.reload)).toHaveProperty('disabled', true)
  })

  it('takes an address from its bar, and drives the page from its toolbar as far as the page can go', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    const back = toolbarButton(mounted, zh.back)
    const forward = toolbarButton(mounted, zh.forward)
    expect(back).toHaveProperty('disabled', true)
    expect(forward).toHaveProperty('disabled', true)

    enter(mounted, ADDRESS_ONE)
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_ONE)
    expect(mounted.view.getByText(zh.loading)).toBeDefined()
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_ONE, 'One'))
    expect(addressBar(mounted).value).toBe(ADDRESS_ONE)
    expect(mounted.view.queryByText(zh.loading)).toBeNull()
    expect(back).toHaveProperty('disabled', true)

    enter(mounted, ADDRESS_TWO)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_TWO, 'Two'))
    expect(addressBar(mounted).value).toBe(ADDRESS_TWO)
    expect(back).toHaveProperty('disabled', false)

    fireEvent.click(back)
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_ONE)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_ONE, 'One'))
    expect(addressBar(mounted).value).toBe(ADDRESS_ONE)
    expect(forward).toHaveProperty('disabled', false)

    fireEvent.click(forward)
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_TWO)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_TWO, 'Two'))

    fireEvent.click(toolbarButton(mounted, zh.reload))
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_TWO)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_TWO, 'Two again'))
    expect(addressBar(mounted).value).toBe(ADDRESS_TWO)
  })

  it('offers the address kept from before this run, and loads it only when Restore page is pressed', async () => {
    const harness = harnessOf()
    const kept = browserAddressCheckpoint({ kind: 'https', url: ADDRESS_ONE, title: 'Saved page' }, 2)
    const mounted = mountTab(harness, harness.list(kept), kept)
    expect(mounted.view.getByText('Saved page')).toBeDefined()
    expect(mounted.view.getByText(ADDRESS_ONE)).toBeDefined()
    expect(mounted.container.querySelector('iframe')).toBeNull()

    const restore = toolbarButton(mounted, zh['restore.action'])
    await settle(async () => {
      await vi.waitFor(() => { expect(restore).toHaveProperty('disabled', false) })
    })
    fireEvent.click(restore)
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_ONE)
    expect(mounted.view.queryByText('Saved page')).toBeNull()
  })

  it('takes the keyboard for the canvas when asked, with the address selected, and says it took it', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    expect(document.activeElement).not.toBe(addressBar(mounted))

    act(() => { mounted.focusRequest.set({ seq: 1, taken: 0 }) })
    expect(document.activeElement).toBe(addressBar(mounted))
    expect(mounted.focusTaken).toHaveBeenCalledExactlyOnceWith(1)

    enter(mounted, ADDRESS_ONE)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_ONE, 'One'))
    addressBar(mounted).blur()
    act(() => { mounted.focusRequest.set({ seq: 2, taken: 1 }) })
    expect(document.activeElement).toBe(addressBar(mounted))
    expect(addressBar(mounted).selectionStart).toBe(0)
    expect(addressBar(mounted).selectionEnd).toBe(ADDRESS_ONE.length)
    expect(mounted.focusTaken).toHaveBeenLastCalledWith(2)
  })

  it('claims its card for the canvas when the keyboard goes into the page', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    enter(mounted, ADDRESS_ONE)
    await addressShown(harness, mounted)
    expect(mounted.claimFocus).not.toHaveBeenCalled()

    fireEvent.focus(mounted.container.querySelector('iframe')!)
    expect(mounted.claimFocus).toHaveBeenCalledOnce()
  })

  it('claims its card when the keyboard goes into a cross-origin page, which fires no focus event: the window blurs', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    enter(mounted, ADDRESS_ONE)
    await addressShown(harness, mounted)
    // The keyboard elsewhere in the application: a blur of the window claims nothing.
    fireEvent.blur(window)
    expect(mounted.claimFocus).not.toHaveBeenCalled()

    // Chromium: the iframe holds the document's focus without an event of its own; only the window says it blurred.
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(mounted.container.querySelector('iframe'))
    fireEvent.blur(window)
    expect(mounted.claimFocus).toHaveBeenCalledOnce()
  })

  it("shows the page under DSH's sandbox, lets it be lifted with a warning, and restored", async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    enter(mounted, ADDRESS_ONE)
    await addressShown(harness, mounted)

    const page = mounted.container.querySelector('iframe')
    expect(page?.getAttribute('sandbox')).toBe(DSH_SANDBOX)
    expect(WEB_BROWSER_SANDBOX).toBe(DSH_SANDBOX)
    expect(mounted.view.queryByText(zh['sandbox.warning'])).toBeNull()

    fireEvent.click(toolbarButton(mounted, zh['sandbox.disable']))
    await settle(async () => {
      await vi.waitFor(() => { expect(mounted.container.querySelector('iframe')?.hasAttribute('sandbox')).toBe(false) })
    })
    expect(mounted.view.getByText(zh['sandbox.warning'])).toBeDefined()
    expect(harness.carrier.addressOf(mounted.container)).toBe(ADDRESS_ONE)

    fireEvent.click(toolbarButton(mounted, zh['sandbox.enable']))
    await settle(async () => {
      await vi.waitFor(() => { expect(mounted.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(DSH_SANDBOX) })
    })
    expect(mounted.view.queryByText(zh['sandbox.warning'])).toBeNull()
  })

  it('says why an address was refused, and clears it at the next one', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    enter(mounted, 'javascript:alert(1)')
    expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol'])
    expect(mounted.container.querySelector('iframe')).toBeNull()

    enter(mounted, ADDRESS_ONE)
    expect(mounted.view.queryByRole('alert')).toBeNull()
    expect(await addressShown(harness, mounted)).toBe(ADDRESS_ONE)
  })

  it('says the page failed to load, and that it moved on to an address it cannot read', async () => {
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    enter(mounted, ADDRESS_ONE)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_ONE, 'One'))

    await settle(() => harness.carrier.fail(mounted.container))
    expect(mounted.view.getByRole('heading', { name: zh['failure.title.unreachable'] })).toBeDefined()
    expect(mounted.view.getByRole('alert').textContent).toContain(ADDRESS_ONE)

    enter(mounted, ADDRESS_TWO)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_TWO, 'Two'))
    expect(mounted.view.queryByRole('alert')).toBeNull()

    await settle(() => harness.carrier.moveOn(mounted.container))
    expect(mounted.view.getByText(zh['address.unknown'])).toBeDefined()
    expect(mounted.view.getByText(zh['address.changed'])).toBeDefined()
    expect(addressBar(mounted).value).toBe(ADDRESS_TWO)
  })

  it('opens its address in the system browser while it knows it, and no longer once the page moved on', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const harness = harnessOf()
    const mounted = mountTab(harness, harness.list(blank()), blank())
    const external = toolbarButton(mounted, zh.external)
    expect(external).toHaveProperty('disabled', true)

    enter(mounted, ADDRESS_ONE)
    await settle(() => harness.carrier.arrive(mounted.container, ADDRESS_ONE, 'One'))
    expect(external).toHaveProperty('disabled', false)
    fireEvent.click(external)
    expect(open).toHaveBeenCalledExactlyOnceWith(ADDRESS_ONE, '_blank', 'noopener,noreferrer')

    await settle(() => harness.carrier.moveOn(mounted.container))
    expect(external).toHaveProperty('disabled', true)
    fireEvent.click(external)
    expect(open).toHaveBeenCalledOnce()
  })

  it('lets its page go when it unmounts, and draws nothing once its tab is gone', async () => {
    const harness = harnessOf()
    const tabId = harness.list(blank())
    const mounted = mountTab(harness, tabId, blank())
    enter(mounted, ADDRESS_ONE)
    await addressShown(harness, mounted)
    const page = mounted.container.querySelector('iframe')
    expect(page).not.toBeNull()

    mounted.view.unmount()
    expect(page?.isConnected).toBe(false)

    const other = harness.list(blank())
    const second = mountTab(harness, other, blank())
    expect(second.container.querySelector('form')).not.toBeNull()
    harness.unlist(other)
    await settle(async () => {
      await vi.waitFor(() => { expect(second.container.querySelector('form')).toBeNull() })
    })
  })
})
