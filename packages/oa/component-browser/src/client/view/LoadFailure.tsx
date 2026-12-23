/**
 * What a tab shows in place of a page that did not load, as Chrome does: what went wrong, what to do about it, and, for
 * a certificate the system does not trust, the way on in spite of it. That way is here and nowhere else.
 * @module
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserLoadError } from '../../contract.ts'
import type { BrowserLocaleKey } from '../locales.ts'
import { certificateWords, daysText } from './certificate-words.ts'
import { CertificatePanel } from './CertificatePanel.tsx'
import { failurePageOf } from './failure-pages.ts'
import { InlineLink, RichText, type RichTextValues } from './RichText.tsx'
import colors from './chrome-colors.module.css'
import css from './LoadFailure.module.css'

type Translate = TranslateNS<'oaBrowser'>
type CertificateError = Extract<BrowserLoadError, { readonly kind: 'certificate' }>
type OtherError = Exclude<BrowserLoadError, CertificateError>

/** Where Chrome's own link on its warning leads. */
const ABOUT_THE_WARNING = 'https://support.google.com/chrome/answer/6098869'
/** What Chrome puts before a status, and before the name of a fault; the same in every language, as are the names under it. */
const HTTP_ERROR = 'HTTP ERROR'
const NETWORK_ERROR = 'net::'

/** What {@link LoadFailure} draws and what its buttons do. */
export interface LoadFailureProps {
  readonly error: BrowserLoadError
  /** The address asked for, for a failure that does not tell its own. */
  readonly address: string | undefined
  /** The language the words are in. */
  readonly language: string
  /** Go back to where it was safe. */
  readonly onLeave: () => void
  readonly onReload: () => void
  /** Load the page in spite of its certificate. */
  readonly onProceed: (refusalId: string) => void
  /** Open an address beside this tab. */
  readonly onOpen: (url: string) => void
  readonly t: Translate
}

function hostOf(address: string): string {
  return URL.canParse(address) ? new URL(address).hostname : address
}

/** The part of a page that is folded, and the button that unfolds it. */
interface Details {
  readonly isOpen: boolean
  readonly label: string
  readonly toggle: () => void
  readonly content: ReactNode
}

/** What the two kinds of page have in common: the message, the buttons under it, and the details they unfold. */
interface PageProps {
  readonly className: string
  readonly icon: string
  readonly title: ReactNode
  readonly message: ReactNode
  readonly primary?: { readonly label: string; readonly run: () => void } | undefined
  readonly details?: Details | undefined
}

function Page({ className, icon, title, message, primary, details }: PageProps): ReactNode {
  const isOpen = details?.isOpen === true
  const page = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // The buttons at the bottom do not scroll, and leave the scrollbar its room; no stylesheet knows how much that is.
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null) return
    const measure = (): void => {
      page.current?.style.setProperty('--page-scrollbar-width', `${element.offsetWidth - element.clientWidth}px`)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => { observer.disconnect() }
  }, [])
  return (
    <div ref={page} className={isOpen ? `${className} ${css.isOpen}` : className}>
      <div ref={scroller} className={css.scroller}>
        <div className={css.body}>
          <div className={css.wrapper}>
            <div className={css.main}>
              <div className={icon} />
              <div className={css.message}>
                <h1 className={css.title}>{title}</h1>
                {message}
              </div>
            </div>
            <div className={css.nav}>
              {primary !== undefined && (
                <button type='button' className={`${css.button} ${css.primary}`} onClick={primary.run}>{primary.label}</button>
              )}
              {details !== undefined && (
                <button type='button' className={`${css.button} ${css.secondary}`} aria-expanded={isOpen} onClick={details.toggle}>
                  {details.label}
                </button>
              )}
            </div>
            {isOpen && <div className={css.details}>{details.content}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

function NetworkFailure({ error, address, isOpen, toggle, onReload, t }: Omit<LoadFailureProps, 'error'> & {
  readonly error: OtherError
  readonly isOpen: boolean
  readonly toggle: () => void
}): ReactNode {
  const { title, reason, suggestions, fixes, canReload, isOffline } = failurePageOf(error)
  const url = ('url' in error ? error.url : undefined) ?? address ?? ''
  const plain: RichTextValues = { host: hostOf(url) }
  const values: RichTextValues = { host: <strong>{hostOf(url)}</strong>, url: <strong>{url}</strong> }
  const isOneSuggestion = suggestions.length === 1
  const message = (
    <>
      {reason !== undefined && <p><RichText text={t(reason)} values={values} /></p>}
      {suggestions.length > 0 && (
        <div className={css.suggestions}>
          <p>{!isOneSuggestion && t('failure.try')}</p>
          <ul className={isOneSuggestion ? css.single : undefined}>
            {suggestions.map(each => (
              <li key={each}>
                <RichText text={t(`failure.try.${each}`)} values={values} onLink={toggle} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={css.errorCode}>{codeOf(error, t)}</div>
    </>
  )
  const content = fixes.map(each => (
    <div key={each} className={css.fix}>
      <div className={css.fixTitle}>{t(`failure.fix.${each}`)}</div>
      <div className={css.fixBody}>{t(`failure.fix.${each}.how`)}</div>
    </div>
  ))
  const details: Details = { isOpen, label: t(isOpen ? 'failure.hideDetails' : 'failure.details'), toggle, content }
  const className = `${css.page} ${colors.colors} ${css.network}`
  return (
    <Page
      className={isOffline === true ? `${className} ${css.offline}` : className}
      icon={isOffline === true ? `${css.icon} ${css.iconOffline}` : css.icon as string}
      title={<RichText text={t(title)} values={plain} />}
      message={message}
      primary={canReload ? { label: t('failure.reload'), run: onReload } : undefined}
      details={fixes.length === 0 ? undefined : details}
    />
  )
}

function codeOf(error: OtherError, t: Translate): string {
  switch (error.kind) {
    case 'network': return error.name
    case 'http': return `${HTTP_ERROR} ${error.status}`
    case 'crashed': return t('failure.crashCode', { code: error.exitCode })
    case 'unknown': return ''
  }
}

function CertificateFailure({ error, language, isOpen, toggle, onLeave, onReload, onProceed, onOpen, t }: Omit<LoadFailureProps, 'error'> & {
  readonly error: CertificateError
  readonly isOpen: boolean
  readonly toggle: () => void
}): ReactNode {
  const { refusal } = error
  const { certificate, host, canAccept } = refusal
  const [now] = useState(() => Date.now())
  const [isDebugging, setDebugging] = useState(false)
  const [isPanelOpen, setPanelOpen] = useState(false)
  const toggleDebugging = useCallback((): void => { setDebugging(is => !is) }, [])
  const openPanel = useCallback((): void => { setPanelOpen(true) }, [])
  const closePanel = useCallback((): void => { setPanelOpen(false) }, [])
  const learnMore = useCallback((): void => { onOpen(ABOUT_THE_WARNING) }, [onOpen])
  const proceed = useCallback((): void => { onProceed(refusal.id) }, [onProceed, refusal.id])
  const plain: RichTextValues = { host }
  const words = certificateWords(refusal, now, language)
  const values: RichTextValues = {
    host: <strong>{host}</strong>, name: <strong>{certificate.firstHostName}</strong>, days: words.days, today: daysText(now, language),
  }
  const debugging: readonly (readonly [string, ReactNode])[] = [
    ['Subject', certificate.issuedTo], ['Issuer', certificate.issuedBy],
    ['Expires on', daysText(certificate.validUntil, language, 'long')], ['Current date', daysText(now, language, 'long')],
    ['PEM encoded chain', <span key='pem' className={css.pem}>{certificate.pem}</span>],
  ]
  const content = (
    <>
      <InlineLink className={css.errorCode} onPress={toggleDebugging}>{NETWORK_ERROR + refusal.error}</InlineLink>
      {isDebugging && (
        <div className={css.debugging}>
          {debugging.map(([name, value]) => (
            <p key={name} className={css.paragraph}><span className={css.debuggingTitle}>{`${name}: `}</span>{value}</p>
          ))}
        </div>
      )}
      {words.paragraphs.map(key => (
        <p key={key} className={css.paragraph}><RichText text={t(key)} values={canAccept ? values : plain} onLink={openPanel} /></p>
      ))}
      {canAccept && (
        <p className={css.paragraph}>
          <InlineLink className={css.proceed} onPress={proceed}>{t('failure.certificate.proceed', { host })}</InlineLink>
        </p>
      )}
    </>
  )
  const primary: { readonly key: BrowserLocaleKey; readonly run: () => void } = canAccept
    ? { key: 'failure.certificate.back', run: onLeave } : { key: 'failure.reload', run: onReload }
  return (
    <>
      <Page
        className={`${css.page} ${colors.colors} ${css.certificate}`}
        icon={css.icon as string}
        title={t('failure.certificate.title')}
        message={<p><RichText text={t('failure.certificate.message')} values={values} onLink={learnMore} /></p>}
        primary={{ label: t(primary.key), run: primary.run }}
        details={{ isOpen, label: t(isOpen ? 'failure.certificate.hide' : 'failure.certificate.advanced'), toggle, content }}
      />
      {isPanelOpen && <CertificatePanel certificate={certificate} now={now} language={language} onClose={closePanel} t={t} />}
    </>
  )
}

/**
 * Draw why a page did not load. The details are folded each time a page does not, whatever was unfolded before.
 * @param props - the failure, the address, and what the buttons do.
 * @returns the page's stand-in.
 */
export function LoadFailure({ error, ...rest }: LoadFailureProps): ReactNode {
  const [openedFor, setOpenedFor] = useState<BrowserLoadError>()
  const isOpen = openedFor === error
  const toggle = useCallback((): void => { setOpenedFor(isOpen ? undefined : error) }, [isOpen, error])
  const isCertificate = error.kind === 'certificate'
  const root = useMemo(() => ({ 'data-oa-browser-failure': isCertificate ? 'certificate' : 'page' }), [isCertificate])
  return (
    <section role='alert' {...root}>
      {isCertificate
        ? <CertificateFailure key={error.refusal.id} error={error} isOpen={isOpen} toggle={toggle} {...rest} />
        : <NetworkFailure error={error} isOpen={isOpen} toggle={toggle} {...rest} />}
    </section>
  )
}
