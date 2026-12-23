/** Main-process ownership and fixed isolation policy for Sidebar webview guests. */
import { randomUUID } from 'node:crypto'
import { isIPv6 } from 'node:net'
import { app, session, type BrowserWindow, type Certificate, type Session, type WebContents } from 'electron'
import type {
  DesktopBrowserLeaseId, DesktopBrowserOpenRequest, DesktopBrowserRefusedCertificate, DesktopBrowserReservation,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { certificateHostOf, type BrowserCertificates } from './browser-certificates.ts'
import { refusalOf } from './browser-refusals.ts'
import { StrictHosts } from './browser-strict-hosts.ts'
import { DESKTOP_IPC } from './ipc.ts'

/** What a user may accept a certificate in spite of: who signed it, when it holds, and whose name it has. A revoked one never. */
const ACCEPTABLE_ERRORS: ReadonlySet<string> = new Set([
  'ERR_CERT_AUTHORITY_INVALID', 'ERR_CERT_DATE_INVALID', 'ERR_CERT_COMMON_NAME_INVALID',
])
const ERROR_PREFIX = 'net::'
/** What a verify procedure answers to have Chromium's own finding stand. */
const AS_CHROMIUM_FOUND = -3

/** What a person does to press a button; moving the mouse is nothing of the kind. */
const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'keyUp', 'touchEnd', 'gestureTap'])
/** Acceptance is asked for right after the press that meant it. */
const PRESSED_WITHIN_MS = 1000

/** The storage and connections one workspace's guests share. */
interface GuestPartition {
  readonly name: string
  readonly session: Session
  readonly strictHosts: StrictHosts
  /** Connections made under an acceptance that is over may still be open, and are closed before the next page. */
  hasOldConnections: boolean
  /** While they are being closed. */
  closing?: Promise<void> | undefined
}

interface GuestLease {
  readonly owner: WebContents
  readonly partition: GuestPartition
  attached: boolean
  guest?: WebContents
  /** Counts the pages the guest went to, so that what is found out of one is not taken for the next. */
  navigation: number
  /** Until the guest goes elsewhere: the certificate that keeps it from its page. */
  refused?: { readonly refusal: DesktopBrowserRefusedCertificate; readonly fingerprint: string } | undefined
  releaseInput?: () => void
}

/** Owns workspace storage partitions independently from individual tab guests. */
export class DesktopBrowserGuests {
  private readonly partitions = new Map<string, GuestPartition>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()
  /** When each application window was last pressed, by the clock of `performance.now()`. */
  private readonly pressedAt = new WeakMap<WebContents, number>()
  /** While what is over is being ended: every request made meanwhile waits for it. */
  private ending: Promise<void> | undefined

  /**
   * @param hostUrl - current authenticated DSH Host, which guests cannot request.
   * @param certificates - what the user accepted although the system does not trust it.
   */
  constructor(
    private readonly hostUrl: () => string | undefined,
    private readonly certificates: Pick<BrowserCertificates, 'isAccepted' | 'hasAny' | 'accept' | 'revoke' | 'dropExpired'>,
  ) {}

  /**
   * Reserve one guest in a workspace's process-lifetime partition.
   * @param owner - authenticated primary application WebContents.
   * @param workspace - workspace identity received over IPC.
   * @returns opaque lease and the partition approved for it.
   */
  acquire(owner: WebContents, workspace: unknown): DesktopBrowserReservation {
    if (typeof workspace !== 'string' || workspace.length === 0 || workspace.length > 4096) {
      throw new Error('desktop browser: a workspace storage identity is required')
    }
    let partition = this.partitions.get(workspace)
    if (partition === undefined) {
      const name = `dsh-sidebar-browser-${randomUUID()}`
      const browserSession = session.fromPartition(name)
      partition = { name, session: browserSession, strictHosts: new StrictHosts(browserSession), hasOldConnections: false }
      this.configureSession(partition)
      this.partitions.set(workspace, partition)
    }
    const lease = randomUUID() as DesktopBrowserLeaseId
    this.leases.set(lease, { owner, partition, attached: false, navigation: 0 })
    return { lease, partition: partition.name }
  }

  /**
   * Release only a lease issued to this application window; workspace storage survives.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) return
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    lease.releaseInput?.()
    this.leases.delete(key)
    const guest = lease.guest
    if (guest !== undefined && !guest.isDestroyed()) {
      const destroyed = new Promise<void>((resolve) => { guest.once('destroyed', resolve) })
      guest.close({ waitForBeforeUnload: false })
      await destroyed
    }
  }

  /**
   * What keeps a guest from its page, when that is a certificate.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   * @returns what is to be shown to the user.
   */
  refusedCertificate(owner: WebContents, id: unknown): DesktopBrowserRefusedCertificate | undefined {
    return this.ownLease(owner, id)?.refused?.refusal
  }

  /**
   * Accept the certificate that keeps a guest from its page. Which one that is, is what this process saw; the sender only
   * says which refusal the user was shown.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   * @param refusalId - the refusal, received over IPC.
   * @returns whether it was accepted; false when the guest is kept by another one by now, by none, or for good.
   * @throws when nobody pressed anything in the window just now: a script of the application asks, not the user.
   */
  async acceptCertificate(owner: WebContents, id: unknown, refusalId: unknown): Promise<boolean> {
    const isPressed = performance.now() - (this.pressedAt.get(owner) ?? -Infinity) <= PRESSED_WITHIN_MS
    if (!isPressed) {
      throw /* plain-error: Told to the application's own page alone. */ new Error('desktop browser: only the user accepts a certificate')
    }
    const lease = this.ownLease(owner, id)
    const refused = lease?.refused
    if (lease === undefined || refused === undefined || refused.refusal.id !== refusalId || !refused.refusal.canAccept) return false
    lease.refused = undefined
    const { host, error } = refused.refusal
    await this.certificates.accept({ host, error, fingerprint: refused.fingerprint })
    return true
  }

  /**
   * Whether the user accepted a certificate for the host of the page a guest shows. Asked of the record and not of the
   * connection, as one opened earlier is used again without showing its certificate.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   * @returns true while one is accepted.
   */
  async isCertificateAccepted(owner: WebContents, id: unknown): Promise<boolean> {
    const host = this.hostShown(this.ownLease(owner, id))
    return host !== undefined && await this.certificates.hasAny(host)
  }

  /**
   * Take back what was accepted for the host of the page a guest shows, for every guest: they share the record.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   * @returns once it is saved, and the pages of that host load again.
   */
  async revokeCertificates(owner: WebContents, id: unknown): Promise<void> {
    const host = this.hostShown(this.ownLease(owner, id))
    if (host === undefined) return
    try {
      await this.certificates.revoke(host)
    } finally {
      await this.endConnections()
      for (const lease of this.leases.values()) {
        const isRefused = lease.refused !== undefined
        if (!isRefused && this.hostShown(lease) === host) lease.guest?.reloadIgnoringCache()
      }
    }
  }

  /**
   * Install attachment checks before the application document can create a webview.
   * @param window - primary application window.
   * @param attachInput - attaches native input after guest ownership is verified and returns its disposer.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {
    const owner = window.webContents
    owner.on('input-event', (_event, { type }) => {
      if (PRESSES.has(type)) this.pressedAt.set(owner, performance.now())
    })
    owner.on('will-attach-webview', (event, preferences, params) => {
      const id = typeof params.src === 'string' && params.src.startsWith('about:blank#')
        ? params.src.slice('about:blank#'.length) : ''
      const lease = this.leases.get(id as DesktopBrowserLeaseId)
      if (lease === undefined || lease.owner !== owner || lease.attached || params.partition !== lease.partition.name) {
        event.preventDefault()
        return
      }
      lease.attached = true
      // Keep Electron's allowpopups dispatch flag; the guest handler still denies native windows.
      for (const key of Object.keys(preferences)) {
        if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key)
      }
      Object.assign(preferences, {
        partition: lease.partition.name,
        nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true,
        devTools: !app.isPackaged,
      })
      params.httpreferrer = ''
    })
    owner.on('did-attach-webview', (_event, guest) => {
      let attachedLease: DesktopBrowserLeaseId | undefined
      // The first document is an inert about:blank carrying the approved lease.
      // Bind on the main-process event before the renderer can navigate the ready guest.
      guest.once('dom-ready', () => {
        const url = guest.getURL()
        const id = (url.startsWith('about:blank#') ? url.slice('about:blank#'.length) : '') as DesktopBrowserLeaseId
        const lease = this.leases.get(id)
        if (lease === undefined || lease.owner !== owner || lease.guest !== undefined) {
          guest.close({ waitForBeforeUnload: false })
          return
        }
        lease.guest = guest
        attachedLease = id
        lease.releaseInput = attachInput(guest, id)
        guest.once('destroyed', () => { lease.releaseInput?.(); this.leases.delete(id) })
      })
      guest.setWindowOpenHandler(({ url, postBody }) => {
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (attachedLease !== undefined && lease?.guest === guest && lease.owner === owner && !owner.isDestroyed()
          && postBody === undefined && this.allowedNavigation(url)) {
          const request: DesktopBrowserOpenRequest = { lease: attachedLease, url: new URL(url).href }
          owner.send(DESKTOP_IPC.browserOpenRequested, request)
        }
        return { action: 'deny' }
      })
      guest.on('will-frame-navigate', (event) => {
        if (event.isMainFrame && !this.allowedNavigation(event.url)) event.preventDefault()
      })
      guest.on('will-redirect', (event, url, _inPlace, mainFrame) => {
        if (mainFrame && !this.allowedNavigation(url)) event.preventDefault()
      })
      guest.on('will-attach-webview', (event) => { event.preventDefault() })
      const leaseNow = (): GuestLease | undefined => attachedLease === undefined ? undefined : this.leases.get(attachedLease)
      guest.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
        const lease = leaseNow()
        if (!mainFrame || inPlace || lease === undefined) return
        lease.navigation += 1
        lease.refused = undefined
      })
      guest.on('certificate-error', (event, url, error, certificate, callback, isMainFrame) => {
        event.preventDefault()
        this.judge({ url, error: error.replace(ERROR_PREFIX, ''), certificate, isMainFrame, lease: leaseNow() }).catch((failure: unknown) => {
          console.error('Desktop browser: a certificate could not be decided on and is refused', failure)
          return false
        }).then(callback).catch((failure: unknown) => { console.error(failure) })
      })
      guest.on('login', (event, _details, _authInfo, callback) => { event.preventDefault(); callback() })
    })
    const releaseAll = (): void => {
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    owner.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) releaseAll()
    })
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', releaseAll)
  }

  /**
   * Decide on a certificate the system does not trust. Only one the user accepted for the host passes, for its page and
   * for what any page asks of that host, and none for a host that insists on a sound one. What keeps a page itself from
   * loading is remembered for the user to see.
   */
  private async judge({ url, error, certificate, isMainFrame, lease }: {
    readonly url: string
    readonly error: string
    readonly certificate: Certificate
    readonly isMainFrame: boolean
    readonly lease: GuestLease | undefined
  }): Promise<boolean> {
    const host = certificateHostOf(url)
    if (host === undefined || lease === undefined) return false
    const { navigation } = lease
    const { fingerprint } = certificate
    const isAcceptable = ACCEPTABLE_ERRORS.has(error)
    const isAccepted = isAcceptable && await this.certificates.isAccepted({ host, error, fingerprint })
    if (!isAccepted && !isMainFrame) return false
    const isStrictHost = await lease.partition.strictHosts.isStrict(url)
    if (isAccepted && !isStrictHost) return true
    if (isMainFrame && lease.navigation === navigation) {
      const canAccept = isAcceptable && !isStrictHost
      lease.refused = { refusal: refusalOf({ url, host, error, isStrictHost, canAccept }, certificate), fingerprint }
    }
    return false
  }

  /** The lease an IPC sender names, if it is there. */
  private ownLease(owner: WebContents, id: unknown): GuestLease | undefined {
    const lease = typeof id === 'string' ? this.leases.get(id as DesktopBrowserLeaseId) : undefined
    if (lease !== undefined && lease.owner !== owner) {
      throw /* plain-error: Told to the application's own page alone. */ new Error('desktop browser: guest belongs to another window')
    }
    return lease
  }

  private hostShown(lease: GuestLease | undefined): string | undefined {
    const guest = lease?.guest
    return guest === undefined || guest.isDestroyed() ? undefined : certificateHostOf(guest.getURL())
  }

  /**
   * A connection made under an acceptance is used again without asking, so it must not outlive the acceptance. One that
   * is in use stays until its page is left, as in Chrome.
   */
  private async endConnections(): Promise<void> {
    await Promise.all([...this.partitions.values()].map(partition => partition.session.closeAllConnections()))
  }

  private endExpired(): Promise<void> {
    const end = async (): Promise<void> => {
      if (await this.certificates.dropExpired()) await this.endConnections()
    }
    this.ending ??= end().finally(() => { this.ending = undefined })
    return this.ending
  }

  /**
   * A host that shows a sound certificate needs no acceptance any more, whichever page asked it for whatever: what the
   * user accepted for it is taken back, as Chrome does (SSLManager::DidStartResourceResponse).
   */
  private async foundSound(hostname: string): Promise<void> {
    const host = isIPv6(hostname) ? `[${hostname}]` : hostname
    if (!await this.certificates.hasAny(host)) return
    try {
      await this.certificates.revoke(host)
    } finally {
      // Not closed at once: the connection the certificate was just shown on would go with the others.
      for (const partition of this.partitions.values()) partition.hasOldConnections = true
    }
  }

  private closeOldConnections(partition: GuestPartition): Promise<void> {
    if (partition.hasOldConnections) {
      partition.hasOldConnections = false
      partition.closing = partition.session.closeAllConnections().finally(() => { partition.closing = undefined })
    }
    return partition.closing ?? Promise.resolve()
  }

  private configureSession(partition: GuestPartition): void {
    const browserSession = partition.session
    browserSession.setCertificateVerifyProc(({ hostname, errorCode }, callback) => {
      const isSound = errorCode === 0
      const noted = isSound ? this.foundSound(hostname) : Promise.resolve()
      noted.catch((error: unknown) => {
        console.error('Desktop browser: an acceptance that is not needed any more is taken back for this run only', error)
      }).finally(() => { callback(AS_CHROMIUM_FOUND) })
    })
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    browserSession.on('will-download', (event) => { event.preventDefault() })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      const cancel = network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol)
      if (cancel || !network) {
        callback({ cancel })
        return
      }
      // Before it can go over a connection made under an acceptance that is over by now.
      const isPage = details.resourceType === 'mainFrame'
      const ended = isPage ? this.endExpired().then(() => this.closeOldConnections(partition)) : this.endExpired()
      ended.then(() => { callback({}) }, (error: unknown) => {
        console.error('Desktop browser: the accepted certificates could not be checked; the request is stopped', error)
        callback({ cancel: true })
      })
    })
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
