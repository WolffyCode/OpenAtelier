/** Refusals as the main process tells of them, for the tests of what a tab does with one. */
import type { DesktopBrowserCertificate, DesktopBrowserRefusedCertificate } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'

const DAY_MS = 24 * 60 * 60 * 1000

/** What a test says of a refusal that is not as usual. */
export interface RefusalChanges extends Partial<Omit<DesktopBrowserRefusedCertificate, 'certificate'>> {
  readonly certificate?: Partial<DesktopBrowserCertificate>
}

/**
 * A refusal of a certificate nobody but its maker signed, that holds now and may be accepted.
 * @param changes - what is not as usual about it.
 * @returns the refusal.
 */
export function refusalWith({ certificate, ...changes }: RefusalChanges = {}): DesktopBrowserRefusedCertificate {
  const now = Date.now()
  return {
    id: 'refusal-1', url: 'https://dev.example:8443/a', host: 'dev.example', error: 'ERR_CERT_AUTHORITY_INVALID',
    isStrictHost: false, canAccept: true, ...changes,
    certificate: {
      issuedTo: 'maker.example', issuedBy: 'The Maker', validFrom: now - DAY_MS, validUntil: now + DAY_MS, sha256: '00:AB:FF',
      firstHostName: 'first.example', isForHost: true, pem: '-----BEGIN CERTIFICATE-----', ...certificate,
    },
  }
}
