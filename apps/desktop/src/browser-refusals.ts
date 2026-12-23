/** What a person is told of a certificate the system does not trust, before they decide on it. */
import { randomUUID, X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import type { Certificate } from 'electron'
import type { DesktopBrowserCertificate, DesktopBrowserRefusedCertificate } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'

const MS_PER_SECOND = 1000
/** Enough for any honest name. */
const NAME_AT_MOST = 200
/** Control characters, and those that hide, join or turn around the text next to them. */
const DECEIVING_CHARACTERS = /[\p{Cc}\p{Cf}]/gu
const FINGERPRINT_PREFIX = 'sha256/'
/** In Node's writing of the names, where one with a character of its own meaning is quoted, and passed over here. */
const FIRST_HOST_NAME = /(?:^|, )DNS:([^,"]+)/u

/** A name out of a certificate, whose maker chose it. */
function readable(name: string): string {
  return Array.from(name.replaceAll(DECEIVING_CHARACTERS, '')).slice(0, NAME_AT_MOST).join('')
}

function hexadecimal(fingerprint: string): string {
  const digits = Buffer.from(fingerprint.slice(FINGERPRINT_PREFIX.length), 'base64').toString('hex').toUpperCase()
  return digits.match(/../gu)?.join(':') ?? ''
}

/** The hosts a certificate is made out to; one that cannot be read is made out to none. */
function hostsOf(pem: string, host: string): Pick<DesktopBrowserCertificate, 'firstHostName' | 'isForHost'> {
  const address = host.replaceAll(/^\[|\]$/gu, '')
  try {
    const certificate = new X509Certificate(pem)
    const matched = isIP(address) === 0 ? certificate.checkHost(address) : certificate.checkIP(address)
    const firstHostName = FIRST_HOST_NAME.exec(certificate.subjectAltName ?? '')?.[1]
    return { isForHost: matched !== undefined, firstHostName: firstHostName === undefined ? undefined : readable(firstHostName) }
  } catch (error) {
    console.warn('Desktop browser: a refused certificate could not be read', error)
    return { isForHost: false, firstHostName: undefined }
  }
}

function described(host: string, certificate: Certificate): DesktopBrowserCertificate {
  const { subject, subjectName, issuer, issuerName, validStart, validExpiry, fingerprint, data } = certificate
  return {
    issuedTo: readable(subject.commonName || subjectName),
    issuedBy: readable(issuer.commonName || issuerName),
    validFrom: validStart * MS_PER_SECOND,
    validUntil: validExpiry * MS_PER_SECOND,
    sha256: hexadecimal(fingerprint),
    ...hostsOf(data, host),
    pem: data,
  }
}

/**
 * Tell of a refusal.
 * @param refused - the page not loaded, its host, the fault, and whether it can be passed over.
 * @param certificate - as Electron gives it.
 * @returns the refusal, under a name of its own.
 */
export function refusalOf(
  refused: Pick<DesktopBrowserRefusedCertificate, 'url' | 'host' | 'error' | 'isStrictHost' | 'canAccept'>, certificate: Certificate,
): DesktopBrowserRefusedCertificate {
  return { ...refused, id: randomUUID(), certificate: described(refused.host, certificate) }
}
