/** When the connections made under an accepted certificate are closed, and what waits for that. */
import { beforeEach, expect, it, vi } from 'vitest'
import type { OnBeforeRequestListenerDetails, WebContents } from 'electron'

type BeforeRequest = (details: Pick<OnBeforeRequestListenerDetails, 'url' | 'resourceType'>, callback: (answer: { cancel?: boolean }) => void) => void

const electron = vi.hoisted(() => ({
  closeAllConnections: vi.fn<() => Promise<void>>(),
  onBeforeRequest: vi.fn<(listener: unknown) => void>(),
}))
vi.mock('electron', () => ({ app: { isPackaged: true }, session: { fromPartition: () => ({
  setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
  setDisplayMediaRequestHandler: vi.fn(), on: vi.fn(),
  closeAllConnections: electron.closeAllConnections,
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
