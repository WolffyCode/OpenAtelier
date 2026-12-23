/** Which of the dictionary's sentences say what is wrong with a certificate, as Chrome chooses them. */
import type { DesktopBrowserRefusedCertificate } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { pluralFormOf } from '@openatelier/canvas/client/plural'
import type { BrowserLocaleKey } from '../locales.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/** The sentences, and the days they count. */
export interface CertificateWords {
  readonly paragraphs: readonly BrowserLocaleKey[]
  readonly days: number
}

/**
 * Write a day.
 * @param time - in milliseconds since the epoch.
 * @param language - the language to write it in.
 * @param style - how much to write out.
 * @returns the day.
 */
export function daysText(time: number, language: string, style: 'full' | 'long' = 'full'): string {
  return new Intl.DateTimeFormat(language, { dateStyle: style }).format(time)
}

function wholeDays(duration: number): number {
  return Math.max(1, Math.floor(duration / DAY_MS))
}

/** Why nobody can pass over it. */
function finalReason({ error, isStrictHost }: DesktopBrowserRefusedCertificate): BrowserLocaleKey {
  if (isStrictHost) return 'failure.certificate.strict'
  return error === 'ERR_CERT_REVOKED' ? 'failure.certificate.revoked' : 'failure.certificate.unreadable'
}

function datesWords({ validFrom, validUntil }: DesktopBrowserRefusedCertificate['certificate'], now: number, language: string): CertificateWords {
  if (now > validUntil) {
    const days = wholeDays(now - validUntil)
    return { days, paragraphs: [`failure.certificate.expired.${days === 1 ? 'yesterday' : pluralFormOf(days, language)}`] }
  }
  if (now < validFrom) {
    const days = wholeDays(validFrom - now)
    return { days, paragraphs: [`failure.certificate.early.${days === 1 ? 'tomorrow' : pluralFormOf(days, language)}`] }
  }
  return { days: 0, paragraphs: ['failure.certificate.dates'] }
}

/**
 * Choose the sentences for a refusal.
 * @param refusal - what the main process saw.
 * @param now - in milliseconds since the epoch.
 * @param language - the language the days are counted in.
 * @returns the sentences in order.
 */
export function certificateWords(refusal: DesktopBrowserRefusedCertificate, now: number, language: string): CertificateWords {
  const { error, canAccept, certificate } = refusal
  if (!canAccept) return { days: 0, paragraphs: ['failure.certificate.strange', finalReason(refusal)] }
  if (error === 'ERR_CERT_DATE_INVALID') return datesWords(certificate, now, language)
  if (error === 'ERR_CERT_COMMON_NAME_INVALID') {
    const isNamed = certificate.firstHostName !== undefined
    return { days: 0, paragraphs: [isNamed ? 'failure.certificate.name' : 'failure.certificate.noName'] }
  }
  return { days: 0, paragraphs: ['failure.certificate.authority'] }
}
