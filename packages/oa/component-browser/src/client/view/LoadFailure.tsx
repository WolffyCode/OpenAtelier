/**
 * What a tab shows in place of a page that did not load: what went wrong with which site, and the way on. A certificate
 * the system does not trust can be passed over from here, and from nowhere else.
 * @module
 */
import { useCallback, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserLoadError } from '../../contract.ts'
import type { BrowserLocaleKey } from '../locales.ts'
import css from './LoadFailure.module.css'

/** Chromium's numbers for what the user can judge about a certificate: whose name it has, when it holds, who signed it. */
const CERTIFICATE_REASONS: ReadonlyMap<number, BrowserLocaleKey> = new Map([
  [-200, 'failure.certificate.name'], [-201, 'failure.certificate.date'], [-202, 'failure.certificate.authority'],
])
/** Every other thing wrong with a certificate is between these; none of it can be passed over. */
const CERTIFICATE_ERRORS = { first: -299, last: -200 } as const

/** Chromium's numbers for why a site is not reached. */
const PAGE_REASONS: ReadonlyMap<number, BrowserLocaleKey> = new Map([
  [-7, 'failure.page.timeout'], [-102, 'failure.page.refused'], [-105, 'failure.page.unknown'], [-106, 'failure.page.offline'],
  [-118, 'failure.page.timeout'], [-137, 'failure.page.unknown'],
])

const SECURE_PORT = '443'

/** The site as the main process names it, and as it is written for the user. */
interface Site {
  readonly name: string
  readonly shown: string
}

function siteOf(address: string | undefined): Site | undefined {
  if (address === undefined || !URL.canParse(address)) return undefined
  const { hostname, host, port } = new URL(address)
  return { name: `${hostname}:${port === '' ? SECURE_PORT : port}`, shown: host }
}

function isAboutCertificate(code: number | undefined): boolean {
  return code !== undefined && code >= CERTIFICATE_ERRORS.first && code <= CERTIFICATE_ERRORS.last
}

/** What {@link LoadFailure} draws and what its buttons do. */
export interface LoadFailureProps {
  readonly error: BrowserLoadError
  /** The address asked for, for a failure that does not tell its own. */
  readonly address: string | undefined
  readonly canGoBack: boolean
  readonly onBack: () => void
  readonly onRetry: () => void
  /** Load the page in spite of the site's certificate, given as `host:port`. */
  readonly onOpenAnyway: (site: string) => void
  readonly t: TranslateNS<'oaBrowser'>
}

/**
 * Draw why a page did not load.
 * @param props - the failure, the address, and what the buttons do.
 * @returns the page's stand-in.
 */
export function LoadFailure({ error, address, canGoBack, onBack, onRetry, onOpenAnyway, t }: LoadFailureProps): ReactNode {
  const { code, description } = error
  const site = siteOf(error.url ?? address)
  const isCertificate = isAboutCertificate(code)
  const acceptable = code === undefined ? undefined : CERTIFICATE_REASONS.get(code)
  const siteName = site?.name
  const canOpenAnyway = acceptable !== undefined && siteName !== undefined
  const openAnyway = useCallback((): void => { if (siteName !== undefined) onOpenAnyway(siteName) }, [siteName, onOpenAnyway])
  const pageReason = (code === undefined ? undefined : PAGE_REASONS.get(code)) ?? 'failure.page.other'
  const reason = isCertificate ? acceptable ?? 'failure.certificate.other' : pageReason
  return (
    <section className={css.root} role='alert' data-oa-browser-failure={isCertificate ? 'certificate' : 'page'}>
      <div className={css.message}>
        <h2 className={css.title}>{t(isCertificate ? 'failure.certificate' : 'failure.page')}</h2>
        <p className={css.reason}>{t(reason, { site: site?.shown ?? '' })}</p>
        {canOpenAnyway && <p className={css.reason}>{t('failure.certificate.risk')}</p>}
        {description !== undefined && description !== '' && <p className={css.code}>{description}</p>}
        <div className={css.actions}>
          {isCertificate && <Button variant='primary' size='sm' disabled={!canGoBack} onClick={onBack}>{t('failure.back')}</Button>}
          {canOpenAnyway && <Button variant='outline' size='sm' onClick={openAnyway}>{t('failure.openAnyway')}</Button>}
          {!isCertificate && <Button variant='outline' size='sm' onClick={onRetry}>{t('failure.retry')}</Button>}
        </div>
      </div>
    </section>
  )
}
