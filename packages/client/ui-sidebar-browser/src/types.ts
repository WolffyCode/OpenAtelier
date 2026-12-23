/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** A guest's approved, process-local storage partition. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly partition: string
}

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

/** A certificate as a person reads it. Whoever made it chose the words: they are drawn as text alone. */
export interface DesktopBrowserCertificate {
  readonly issuedTo: string
  readonly issuedBy: string
  /** Milliseconds since the epoch. */
  readonly validFrom: number
  readonly validUntil: number
  /** Of the whole certificate, as pairs of hexadecimal digits. */
  readonly sha256: string
  /** The first host it is made out to; undefined when it names none. */
  readonly firstHostName: string | undefined
  /** Whether it is made out to the host asked for, whatever else is wrong with it. */
  readonly isForHost: boolean
  /** The certificate itself. */
  readonly pem: string
}

/** Why a certificate kept a guest from a page. */
export interface DesktopBrowserRefusedCertificate {
  /** Good for this one refusal. */
  readonly id: string
  /** The page that was not loaded. */
  readonly url: string
  readonly host: string
  /** Chromium's name for the fault, as `ERR_CERT_AUTHORITY_INVALID`. */
  readonly error: string
  /** The host insists on a sound certificate, so nobody can pass over the fault. */
  readonly isStrictHost: boolean
  /** Whether {@link DesktopBrowserBridge.acceptCertificate} can be asked for it. */
  readonly canAccept: boolean
  readonly certificate: DesktopBrowserCertificate
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** @param workspace - resolved storage account. @returns one approved guest reservation. */
  acquire(workspace: string): Promise<DesktopBrowserReservation>
  /** @param lease - the caller's reservation. @returns after its guest has been destroyed. */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /** @param lease - originating guest. @param listener - approved URL consumer. @returns unsubscribe callback. */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
  /**
   * What keeps a guest from the page it was going to, when that is its certificate.
   * @param lease - the caller's reservation.
   * @returns what the main process saw; undefined when the guest is not kept from anywhere by one now.
   */
  refusedCertificate(lease: DesktopBrowserLeaseId): Promise<DesktopBrowserRefusedCertificate | undefined>
  /**
   * Accept that certificate for its host for a week, once the user said so. The main process does it only for the
   * refusal it told of last, and only right after the user pressed a key or a button of the mouse in the window.
   * @param lease - the caller's reservation.
   * @param refusalId - which refusal the user was asked about.
   * @returns whether it was accepted; false when the guest is kept by another one by now, or by none.
   */
  acceptCertificate(lease: DesktopBrowserLeaseId, refusalId: string): Promise<boolean>
  /**
   * Whether the user accepted a certificate for the host of the page a guest shows.
   * @param lease - the caller's reservation.
   * @returns true while one is accepted and the page came over a connection that shows one.
   */
  isCertificateAccepted(lease: DesktopBrowserLeaseId): Promise<boolean>
  /**
   * Take back what the user accepted for the host of the page a guest shows: its connections end, and every guest at
   * that host loads its page again.
   * @param lease - the caller's reservation.
   * @returns once that is saved.
   */
  revokeCertificates(lease: DesktopBrowserLeaseId): Promise<void>
}
