/** When the connections made under an accepted certificate are closed, and what waits for that. */
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { OnBeforeRequestListenerDetails, Session, WebContents } from 'electron'

type Verify = NonNullable<Parameters<Session['setCertificateVerifyProc']>[0]>
type BeforeRequest = (details: Pick<OnBeforeRequestListenerDetails, 'url' | 'resourceType'>, callback: (answer: { cancel?: boolean }) => void) => void

const electron = vi.hoisted(() => ({
  closeAllConnections: vi.fn<() => Promise<void>>(),
  onBeforeRequest: vi.fn<(listener: unknown) => void>(),
  setCertificateVerifyProc: vi.fn<(verify: unknown) => void>(),
}))
vi.mock('electron', () => ({ app: { isPackaged: true }, session: { fromPartition: () => ({
  setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
  setDisplayMediaRequestHandler: vi.fn(), on: vi.fn(),
  setCertificateVerifyProc: electron.setCertificateVerifyProc, closeAllConnections: electron.closeAllConnections,
  webRequest: { onBeforeRequest: electron.onBeforeRequest, onBeforeRedirect: vi.fn(), onBeforeSendHeaders: vi.fn() },
}) } }))
const { DesktopBrowserGuests } = await import('../src/browser-guests.ts')

const certificates = {
  isAccepted: vi.fn(async () => false), hasAny: vi.fn(async (_host: string) => false), accept: vi.fn(async () => {}),
  revoke: vi.fn(async (_host: string) => {}), dropExpired: vi.fn(async () => false),
}
/** Every step that can be taken without the test's doing has been taken. */
const settled = () => new Promise((resolve) => { setTimeout(resolve) })

beforeEach(() => {
  vi.resetAllMocks()
  certificates.hasAny.mockResolvedValue(false)
  certificates.dropExpired.mockResolvedValue(false)
  electron.closeAllConnections.mockResolvedValue()
  new DesktopBrowserGuests(() => undefined, certificates).acquire({} as WebContents, 'workspace')
})

function request(resourceType: OnBeforeRequestListenerDetails['resourceType'] = 'mainFrame') {
  const answered = vi.fn<(answer: { cancel?: boolean }) => void>()
  const listener = electron.onBeforeRequest.mock.calls[0]![0] as BeforeRequest
  listener({ url: 'https://dev.example/', resourceType }, answered)
  return answered
}

async function verify(errorCode: number, hostname = 'dev.example') {
  const answered = vi.fn<(answer: number) => void>()
  const listener = electron.setCertificateVerifyProc.mock.calls[0]![0] as Verify
  listener({ hostname, errorCode } as Parameters<Verify>[0], answered)
  await settled()
  return answered
}

it('has every request wait while the connections of what is over are closed', async () => {
  const closing = Promise.withResolvers<undefined>()
  electron.closeAllConnections.mockReturnValue(closing.promise)
  certificates.dropExpired.mockResolvedValueOnce(true)
  const [first, second] = [request(), request('image')]
  await settled()
  const third = request('xhr')
  await settled()
  for (const each of [first, second, third]) expect(each).not.toHaveBeenCalled()
  closing.resolve(undefined)
  await settled()
  for (const each of [first, second, third]) expect(each).toHaveBeenCalledExactlyOnceWith({})
  expect(electron.closeAllConnections).toHaveBeenCalledOnce()
  request()
  await settled()
  expect(certificates.dropExpired).toHaveBeenCalledTimes(2)
})

it.each([['dev.example', 'dev.example'], ['::1', '[::1]']])(
  'takes back what was accepted for %s once it shows a sound certificate, and closes its connections before the next page', async (hostname, host) => {
    certificates.hasAny.mockImplementation(async asked => asked === host)
    expect(await verify(0, hostname)).toHaveBeenCalledExactlyOnceWith(-3)
    expect(certificates.revoke).toHaveBeenCalledExactlyOnceWith(host)
    // The connection the certificate was just shown on is one of them.
    expect(electron.closeAllConnections).not.toHaveBeenCalled()
    request('image')
    await settled()
    expect(electron.closeAllConnections).not.toHaveBeenCalled()
    const closing = Promise.withResolvers<undefined>()
    electron.closeAllConnections.mockReturnValue(closing.promise)
    const pages = [request(), request()]
    await settled()
    for (const page of pages) expect(page).not.toHaveBeenCalled()
    closing.resolve(undefined)
    await settled()
    for (const page of pages) expect(page).toHaveBeenCalledOnce()
    expect(electron.closeAllConnections).toHaveBeenCalledOnce()
  })

it('takes nothing back for a certificate that is not sound, nor where nothing was accepted', async () => {
  expect(await verify(0)).toHaveBeenCalledExactlyOnceWith(-3)
  certificates.hasAny.mockResolvedValue(true)
  expect(await verify(-202)).toHaveBeenCalledExactlyOnceWith(-3)
  expect(certificates.revoke).not.toHaveBeenCalled()
})

it('leaves the finding to Chromium and closes the connections also when that cannot be saved', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  certificates.hasAny.mockResolvedValue(true)
  certificates.revoke.mockRejectedValue(new Error('disk full'))
  expect(await verify(0)).toHaveBeenCalledExactlyOnceWith(-3)
  expect(report).toHaveBeenCalledOnce()
  request()
  await settled()
  expect(electron.closeAllConnections).toHaveBeenCalledOnce()
})
