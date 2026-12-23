// @vitest-environment jsdom
/** The page a tab shows when another did not load: what it says of each failure, and which ways on it offers. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zh, type BrowserLocaleKey } from '../src/client/locales.ts'
import { LoadFailure, type LoadFailureProps } from '../src/client/view/LoadFailure.tsx'
import { electronFixture } from './kernel/electron-harness.client.ts'

afterEach(cleanup)

const messages: Readonly<Record<string, string>> = zh
const t: LoadFailureProps['t'] = (key, params) => (messages[key] ?? key).replace('{site}', String(params?.site))

function draw(error: Partial<LoadFailureProps['error']>, more: Partial<LoadFailureProps> = {}) {
  const acts = { onBack: vi.fn(), onRetry: vi.fn(), onOpenAnyway: vi.fn() }
  const view = render(<LoadFailure
    error={{ code: undefined, description: undefined, url: 'https://dev.example:8443/a', ...error }}
    address='https://asked.example/' canGoBack t={t} {...acts} {...more} />)
  const button = (key: BrowserLocaleKey): HTMLButtonElement | null => view.queryByRole('button', { name: zh[key] })
  return { ...acts, text: () => view.container.textContent, button }
}

describe('a certificate the system does not trust', () => {
  it.each([
    [-200, 'failure.certificate.name'], [-201, 'failure.certificate.date'], [-202, 'failure.certificate.authority'],
  ] as const)('says what is wrong with it (%s) and offers to go back or open anyway', (code, reason) => {
    const { text, button, onBack, onOpenAnyway } = draw({ code })
    expect(text()).toContain(zh['failure.certificate'])
    expect(text()).toContain(zh[reason].replace('{site}', 'dev.example:8443'))
    expect(button('failure.retry')).toBeNull()
    fireEvent.click(button('failure.back')!)
    expect(onBack).toHaveBeenCalledOnce()
    fireEvent.click(button('failure.openAnyway')!)
    expect(onOpenAnyway).toHaveBeenCalledExactlyOnceWith('dev.example:8443')
  })

  it('names the usual port to the main process, and does not write it', () => {
    const { text, button, onOpenAnyway } = draw({ code: -202, url: 'https://dev.example/' })
    expect(text()).toContain(zh['failure.certificate.authority'].replace('{site}', 'dev.example'))
    fireEvent.click(button('failure.openAnyway')!)
    expect(onOpenAnyway).toHaveBeenCalledExactlyOnceWith('dev.example:443')
  })

  it('does not offer to open a site whose certificate was revoked or is broken', () => {
    const { text, button } = draw({ code: -206 })
    expect(text()).toContain(zh['failure.certificate.other'].replace('{site}', 'dev.example:8443'))
    expect(button('failure.openAnyway')).toBeNull()
  })

  it('has nowhere to go back to in a new tab', () => {
    expect(draw({ code: -202 }, { canGoBack: false }).button('failure.back')?.disabled).toBe(true)
  })
})

it.each([
  [-105, 'failure.page.unknown'], [-102, 'failure.page.refused'], [-118, 'failure.page.timeout'], [-106, 'failure.page.offline'],
  [-324, 'failure.page.other'], [undefined, 'failure.page.other'],
] as const)('says why a page was not reached (%s) and offers to try again', (code, reason) => {
  const { text, button, onRetry } = draw({ code })
  expect(text()).toContain(zh[reason].replace('{site}', 'dev.example:8443'))
  expect(button('failure.openAnyway')).toBeNull()
  fireEvent.click(button('failure.retry')!)
  expect(onRetry).toHaveBeenCalledOnce()
})

describe('opening anyway', () => {
  const failed = { isMainFrame: true, errorCode: -202, errorDescription: 'ERR_CERT_AUTHORITY_INVALID', validatedURL: 'https://dev.example/' }

  async function refusedPage() {
    const page = electronFixture()
    page.mount()
    page.frame.loadUrl({ kind: 'https', url: 'https://dev.example/', title: 'dev.example' })
    const guest = await page.guest()
    guest.emit('dom-ready')
    guest.emit('did-fail-load', failed)
    return { page, guest }
  }

  it('loads the page again once the main process accepted the certificate', async () => {
    const { page, guest } = await refusedPage()
    // The guest's first document, which holds its lease, is no page to go back to.
    guest.state.back = true
    guest.emit('did-stop-loading')
    expect(page.frame.getSnapshot()).toMatchObject({ canGoBack: false, error: { code: -202, url: 'https://dev.example/' } })
    guest.loadURL.mockClear()
    page.frame.acceptCertificate?.('dev.example:443')
    expect(page.bridge.acceptCertificate).toHaveBeenCalledExactlyOnceWith(page.reservation.lease, 'dev.example:443')
    expect(guest.loadURL).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(guest.loadURL).toHaveBeenCalledExactlyOnceWith('https://dev.example/') })
    await page.dispose()
  })

  it('leaves a tab alone that went elsewhere meanwhile', async () => {
    const { page, guest } = await refusedPage()
    page.frame.acceptCertificate?.('dev.example:443')
    page.frame.loadUrl({ kind: 'https', url: 'https://other.example/', title: 'other.example' })
    guest.loadURL.mockClear()
    await new Promise((resolve) => { setTimeout(resolve) })
    expect(guest.loadURL).not.toHaveBeenCalled()
    await page.dispose()
  })

  it('says the page cannot be opened when the acceptance could not be saved', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { page } = await refusedPage()
    page.bridge.acceptCertificate.mockRejectedValueOnce(new Error('disk full'))
    page.frame.acceptCertificate?.('dev.example:443')
    await vi.waitFor(() => { expect(page.frame.getSnapshot().error?.code).toBeUndefined() })
    expect(report).toHaveBeenCalled()
    report.mockRestore()
    await page.dispose()
  })
})
