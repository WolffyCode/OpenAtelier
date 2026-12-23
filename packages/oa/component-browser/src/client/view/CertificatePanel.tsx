/** A small panel over the tab on one certificate: whose it is, who signed it, when it holds, and what tells it apart. */
import { useCallback, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { DesktopBrowserCertificate } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './CertificatePanel.module.css'

/** What {@link CertificatePanel} draws. */
export interface CertificatePanelProps {
  readonly certificate: DesktopBrowserCertificate
  /** In milliseconds since the epoch. */
  readonly now: number
  readonly language: string
  readonly onClose: () => void
  readonly t: TranslateNS<'oaBrowser'>
}

interface Row {
  readonly name: string
  readonly value: string
  /** What does not fit about it. */
  readonly fault?: string | undefined
}

function Rows({ rows }: { readonly rows: readonly Row[] }): ReactNode {
  return (
    <dl className={css.rows}>
      {rows.map(({ name, value, fault }) => (
        <div key={name} className={css.row}>
          <dt>{name}</dt>
          <dd>{value}{fault !== undefined && <span className={css.fault}>{fault}</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * Draw a certificate. Its maker chose the names in it, so they are drawn as text alone.
 * @param props - the certificate and what closes the panel.
 * @returns the panel.
 */
export function CertificatePanel({ certificate, now, language, onClose, t }: CertificatePanelProps): ReactNode {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])
  const closeByKey = useCallback((event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }, [onClose])
  const timeText = (time: number): string => new Intl.DateTimeFormat(language, { dateStyle: 'full', timeStyle: 'medium' }).format(time)
  const { issuedTo, issuedBy, validFrom, validUntil, isForHost, sha256 } = certificate
  return (
    <div className={css.backdrop}>
      <div ref={panel} className={css.panel} role='dialog' aria-label={t('certificate')} tabIndex={-1} onKeyDown={closeByKey}>
        <h2 className={css.title}>{t('certificate')}</h2>
        <Rows rows={[
          { name: t('certificate.issuedTo'), value: issuedTo, fault: isForHost ? undefined : t('certificate.wrongName') },
          { name: t('certificate.issuedBy'), value: issuedBy },
        ]} />
        <h3 className={css.subtitle}>{t('certificate.validity')}</h3>
        <Rows rows={[
          { name: t('certificate.issuedOn'), value: timeText(validFrom), fault: now < validFrom ? t('certificate.early') : undefined },
          { name: t('certificate.expiresOn'), value: timeText(validUntil), fault: now > validUntil ? t('certificate.expired') : undefined },
        ]} />
        <h3 className={css.subtitle}>{t('certificate.fingerprint')}</h3>
        <p className={css.fingerprint}>{sha256}</p>
        <div className={css.actions}><Button variant='outline' size='sm' onClick={onClose}>{t('certificate.close')}</Button></div>
      </div>
    </div>
  )
}
