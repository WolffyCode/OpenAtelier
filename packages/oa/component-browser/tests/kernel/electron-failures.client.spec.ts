// @vitest-environment jsdom
/** What a desktop tab makes of a page that did not load, and what it does about a certificate. */
import { expect, it, onTestFinished, vi, type MockInstance } from 'vitest'
import { refusalWith } from '../support/refusals.client.ts'
import { electronFixture } from './electron-harness.client.ts'

const SITE = 'https://dev.example/'
const FAILED = { isMainFrame: true, errorCode: -202, errorDescription: 'ERR_CERT_AUTHORITY_INVALID', validatedURL: SITE }
const STARTED = { isMainFrame: true, isInPlace: false }
const NETWORK_ERROR = { kind: 'network', code: -202, name: 'ERR_CERT_AUTHORITY_INVALID', url: SITE }

/** Whatever was asked of the main process has been answered. */
const answered = () => new Promise((resolve) => { setTimeout(resolve) })

async function askedFor(url = SITE) {
  const page = electronFixture()
  onTestFinished(() => page.dispose())
  page.mount()
  page.frame.loadUrl({ kind: 'https', url, title: 'dev.example' })
  const guest = await page.guest()
  guest.emit('dom-ready')
  const arrive = async (address: string, httpResponseCode = 200): Promise<void> => {
    guest.emit('did-start-navigation', STARTED)
    Object.assign(guest.state, { url: address, loading: false })
    guest.emit('did-navigate', { url: address, httpResponseCode })
    guest.emit('did-stop-loading')
    await answered()
  }
  return { ...page, guestShown: guest, arrive, error: () => page.frame.getSnapshot().error }
}

async function refused() {
  const page = await askedFor()
  const refusal = refusalWith({ url: SITE })
  page.bridge.refusedCertificate.mockResolvedValue(refusal)
  page.guestShown.emit('did-fail-load', FAILED)
  await answered()
  expect(page.error()).toEqual({ kind: 'certificate', refusal, url: SITE })
  return { ...page, refusal }
}

function quiet(): MockInstance<typeof console.error> {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  return report
}

it('tells of the certificate of the very page that did not load', async () => {
  const { bridge, reservation } = await refused()
  expect(bridge.refusedCertificate).toHaveBeenCalledExactlyOnceWith(reservation.lease)
})

it('does not show the certificate of another page, or of none', async () => {
  for (const refusal of [refusalWith({ url: 'https://other.example/' }), undefined]) {
    const { bridge, guestShown, error } = await askedFor()
    bridge.refusedCertificate.mockResolvedValue(refusal)
    guestShown.emit('did-fail-load', FAILED)
    await answered()
    expect(error()).toEqual(NETWORK_ERROR)
  }
})

it('drops what it hears of a certificate once the guest is on its way elsewhere', async () => {
  const { bridge, guestShown, error } = await askedFor()
  bridge.refusedCertificate.mockResolvedValue(refusalWith({ url: SITE }))
  guestShown.emit('did-fail-load', FAILED)
  guestShown.emit('did-start-navigation', STARTED)
  await answered()
  expect(error()).toBeUndefined()
})

it('still says that the page did not load when the main process does not answer', async () => {
  const report = quiet()
  const { bridge, guestShown, error } = await askedFor()
  bridge.refusedCertificate.mockRejectedValue(new Error('gone'))
  guestShown.emit('did-fail-load', FAILED)
  await answered()
  expect(error()).toEqual(NETWORK_ERROR)
  expect(report).toHaveBeenCalledOnce()
})

it('loads the page again once the main process took the answer, whichever it was', async () => {
  for (const isAccepted of [true, false]) {
    const { frame, bridge, reservation, guestShown, refusal } = await refused()
    bridge.acceptCertificate.mockResolvedValue(isAccepted)
    guestShown.loadURL.mockClear()
    frame.certificates!.accept(refusal.id)
    expect(bridge.acceptCertificate).toHaveBeenCalledExactlyOnceWith(reservation.lease, refusal.id)
    expect(guestShown.loadURL).not.toHaveBeenCalled()
    await answered()
    expect(guestShown.loadURL).toHaveBeenCalledExactlyOnceWith(SITE)
  }
})

it('leaves a tab alone that went elsewhere before the answer came', async () => {
  const { frame, guestShown, refusal } = await refused()
  frame.certificates!.accept(refusal.id)
  frame.loadUrl({ kind: 'https', url: 'https://other.example/', title: 'other.example' })
  guestShown.loadURL.mockClear()
  await answered()
  expect(guestShown.loadURL).not.toHaveBeenCalled()
})

it('says so when the answer could not be saved', async () => {
  const report = quiet()
  const { frame, bridge, refusal, error } = await refused()
  bridge.acceptCertificate.mockRejectedValue(new Error('disk full'))
  frame.certificates!.accept(refusal.id)
  await answered()
  expect(error()).toEqual({ kind: 'unknown' })
  expect(report).toHaveBeenCalled()
})

it('leaves a refused page for the one before it', async () => {
  const page = await askedFor()
  await page.arrive('https://before.example/')
  page.guestShown.state.back = true
  page.guestShown.emit('did-start-navigation', STARTED)
  page.guestShown.emit('did-fail-load', { ...FAILED, errorCode: -102 })
  page.guestShown.emit('did-stop-loading')
  page.frame.certificates!.leave()
  expect(page.guestShown.goBack).toHaveBeenCalledOnce()
  expect(page.frame.getSnapshot().target).toBeDefined()
})

it('leaves a refused page with none before it for a blank tab, which can be used again', async () => {
  const { frame, bridge, persist, guestShown, guests } = await refused()
  // The guest's first document, which holds its lease, is no page to go back to.
  guestShown.state.back = true
  guestShown.emit('did-stop-loading')
  frame.certificates!.leave()
  expect(guestShown.goBack).not.toHaveBeenCalled()
  expect(frame.getSnapshot()).toMatchObject({ target: undefined, address: 'empty', error: undefined, loading: false })
  expect(persist).toHaveBeenLastCalledWith({ entries: [], index: -1, navigation: { status: 'empty' } })
  expect(bridge.release).toHaveBeenCalledOnce()
  frame.loadUrl({ kind: 'https', url: SITE, title: 'dev.example' })
  await vi.waitFor(() => { expect(guests).toHaveLength(2) })
})

it('knows the page of a host whose certificate was accepted, until that is taken back', async () => {
  const { frame, bridge, reservation, arrive, guestShown } = await askedFor()
  bridge.isCertificateAccepted.mockResolvedValue(true)
  await arrive(SITE)
  expect(frame.getSnapshot().hasAcceptedCertificate).toBe(true)
  // Moving on within the page is no other page.
  guestShown.emit('did-start-navigation', { isMainFrame: true, isInPlace: true })
  expect(frame.getSnapshot().hasAcceptedCertificate).toBe(true)
  frame.certificates!.revoke()
  expect(bridge.revokeCertificates).toHaveBeenCalledExactlyOnceWith(reservation.lease)
  guestShown.emit('did-start-navigation', STARTED)
  guestShown.emit('did-fail-load', { ...FAILED, errorCode: -102 })
  expect(frame.getSnapshot().hasAcceptedCertificate).toBe(false)
  await arrive(SITE)
  expect(frame.getSnapshot().hasAcceptedCertificate).toBe(true)
  bridge.isCertificateAccepted.mockResolvedValue(false)
  await arrive('https://other.example/')
  expect(frame.getSnapshot().hasAcceptedCertificate).toBe(false)
})

it('hears of it when what was taken back could not be saved', async () => {
  const report = quiet()
  const { frame, bridge, arrive } = await askedFor()
  await arrive(SITE)
  bridge.revokeCertificates.mockRejectedValue(new Error('disk full'))
  frame.certificates!.revoke()
  await answered()
  expect(report).toHaveBeenCalledOnce()
})

it.each([
  [404, true, { kind: 'http', status: 404, url: SITE }],
  [404, false, undefined],
  [200, true, undefined],
])('has a page of its own for a site that answers %i when nothing was sent (%s)', async (status, isNothingSent, expected) => {
  const { guestShown, arrive, error } = await askedFor()
  guestShown.executeJavaScript.mockResolvedValue(isNothingSent)
  await arrive(SITE, status)
  expect(error()).toEqual(expected)
})

it('tells that the page of a tab crashed, and loads it anew', async () => {
  const { frame, guestShown, guests, error } = await askedFor()
  guestShown.emit('render-process-gone', { details: { exitCode: 5 } })
  expect(error()).toEqual({ kind: 'crashed', exitCode: 5 })
  frame.reload()
  await vi.waitFor(() => { expect(guests).toHaveLength(2) })
})
