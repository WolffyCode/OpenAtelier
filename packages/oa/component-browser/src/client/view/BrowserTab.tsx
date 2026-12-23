/**
 * The body of one browser tab. It subscribes to the tab's session and sends it commands; the address, the history and the
 * page are the session's, which `ctx.browser` drives by the same commands. Drawn as DSH's sidebar browser was.
 * @module
 */
import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ReactNode, type RefObject, type SyntheticEvent,
} from 'react'
import {
  Button, ICON_REGULAR_STROKE, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconLinkOutlineRegular,
  IconRefreshOutlineRegular, IconRightUpOutlineRegular, SHIELD_OUTLINE_PATH,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserKind } from '../../contract.ts'
import type { BrowserSessions } from '../sessions.ts'
import { LoadFailure } from './LoadFailure.tsx'
import { SiteWarning } from './SiteWarning.tsx'
import css from './browser.module.css'
import colors from './chrome-colors.module.css'

/** What the registration hands every tab body besides the canvas's own props. */
export interface BrowserInjected {
  readonly sessions: BrowserSessions
  /** The language the window speaks now; the canvas draws the body again when it changes. */
  readonly language: () => string
}

/** What the body reads of what the canvas hands it: the tab's info. It uses none of the hooks every component gets. */
type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo'> & PropsLocale<'oaBrowser'> & BrowserInjected
type Translate = TranslateNS<'oaBrowser'>

/** Where an address opens outside of the tab: a window of the system browser that knows nothing of this page. */
const EXTERNAL_WINDOW_TARGET = '_blank'
const EXTERNAL_WINDOW_FEATURES = 'noopener,noreferrer'
/** What is struck through of the address of a site whose certificate is not to be trusted. */
const SECURE_SCHEME = 'https:'
/** An unsubscribe for a session that is not there; nothing to stop then. */
const RELEASE_NOTHING = (): (() => void) => () => {}

/** DSH's drawing of the sandbox switch, as it was. */
function SandboxPolicyIcon({ sandboxed }: { readonly sandboxed: boolean }): ReactNode {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d={SHIELD_OUTLINE_PATH} stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinejoin="round" />
      {sandboxed
        ? <path d="M12.1654 5.7552L8.9447 9.41475C8.73044 9.65816 8.53628 9.8804 8.35774 10.0423C8.1713 10.2114 7.94235 10.3717 7.64016 10.4254C7.48207 10.4535 7.32 10.4552 7.16151 10.4294C6.85843 10.3801 6.62728 10.2223 6.43836 10.0559C6.25752 9.89653 6.06037 9.67732 5.84264 9.43705L4.72925 8.20897L5.63557 7.38707L6.74897 8.61594C6.98603 8.87755 7.12974 9.03533 7.24673 9.13839C7.31033 9.19443 7.34485 9.21476 7.35823 9.22122C7.38068 9.22484 7.40352 9.22515 7.42593 9.22122C7.40522 9.22502 7.42893 9.23294 7.53583 9.136C7.65132 9.03126 7.79316 8.87139 8.02643 8.60638L11.2479 4.94763L12.1654 5.7552Z" fill="currentColor" />
        : <path d="M10.6074 4.40278L8.00975 6.99973L10.6074 9.59739L9.59736 10.6074L6.9997 8.00978L4.40274 10.6074L3.3927 9.59739L5.98966 6.99973L3.3927 4.40278L4.40274 3.39273L6.9997 5.98969L9.59736 3.39273L10.6074 4.40278Z" fill="currentColor" transform="translate(1.2 0.8)" />}
    </svg>
  )
}

interface SandboxToggleProps {
  readonly sandboxed: boolean
  readonly onToggle: (enabled: boolean) => void
  readonly t: Translate
}

/** The switch of the carrier's embedding sandbox, for a carrier that has one. */
function SandboxToggle({ sandboxed, onToggle, t }: SandboxToggleProps): ReactNode {
  const label = t(sandboxed ? 'sandbox.disable' : 'sandbox.enable')
  const className = sandboxed ? css.tool : `${css.tool} ${css.sandboxOff}`
  return (
    <button type='button' className={className} aria-label={label} title={label} aria-pressed={!sandboxed}
      onClick={() => { onToggle(!sandboxed) }}>
      <SandboxPolicyIcon sandboxed={sandboxed} />
    </button>
  )
}

interface AddressBarProps {
  readonly value: string
  /** The page moved on to an address the carrier cannot read: the bar says so beside the address last asked for. */
  readonly isUnknown: boolean
  /** What stands before the address of a site that is not to be trusted. */
  readonly warning: ReactNode
  readonly inputRef: RefObject<HTMLInputElement | null>
  readonly onChange: (value: string) => void
  readonly t: Translate
}

/** The address bar: the page's address to edit, and the way to submit what was typed. */
function AddressBar({ value, isUnknown, warning, inputRef, onChange, t }: AddressBarProps): ReactNode {
  const className = isUnknown ? `${css.address} ${css.addressUnknown}` : css.address
  const isStruck = warning !== undefined && value.startsWith(SECURE_SCHEME)
  return (
    <div className={warning === undefined ? css.addressBox : `${css.addressBox} ${css.addressWarned}`}>
      {warning}
      <div className={isStruck ? `${css.addressField} ${css.addressFieldStruck}` : css.addressField}>
        <input
          ref={inputRef}
          className={className}
          value={value}
          aria-label={t('address.placeholder')}
          placeholder={t('address.placeholder')}
          spellCheck={false}
          onChange={(event) => { onChange(event.currentTarget.value) }}
        />
        {/* An input draws all of its text alike: this is drawn over it while nobody types. */}
        {isStruck && (
          <span className={`${css.addressStruck} ${colors.colors}`} aria-hidden>
            <s>{SECURE_SCHEME.slice(0, -1)}</s>{value.slice(SECURE_SCHEME.length - 1)}
          </span>
        )}
      </div>
      {isUnknown && <span className={css.addressChanged}>{t('address.changed')}</span>}
      <button type='submit' className={`${css.tool} ${css.addressGo}`} aria-label={t('go')} title={t('go')}>
        <IconLinkOutlineRegular />
      </button>
    </div>
  )
}

/** What the address bar shows: what the user typed, until the tab moves to another address or takes a command. */
function useAddressDraft(url: string | undefined, revision: number): readonly [string, (value: string) => void] {
  const [edit, setEdit] = useState<{ readonly revision: number; readonly value: string }>()
  const isEditOfCurrentRevision = edit !== undefined && edit.revision === revision
  const shown = isEditOfCurrentRevision ? edit.value : url ?? ''
  // The same function until the tab moves on, so that a part taking it need not change each time this draws.
  const editValue = useCallback((value: string): void => { setEdit({ revision, value }) }, [revision])
  return [shown, editValue]
}

/**
 * The tab's body: the page of this tab's session, and the toolbar that drives it.
 * @param props - the canvas's body props, the dictionary and the sessions.
 * @returns the tab's content.
 */
export function BrowserTab({ useComponentInfo, t, sessions, language }: Props): ReactNode {
  const info = useComponentInfo<BrowserKind>()
  const component = info.component
  const actions = info.actions
  const session = sessions.sessionOf(component.id)
  const viewportId = useId()
  const addressInput = useRef<HTMLInputElement>(null)
  const subscribe = useCallback((listener: () => void) => session?.subscribe(listener) ?? RELEASE_NOTHING(), [session])
  const readSnapshot = useCallback(() => session?.getSnapshot(), [session])
  const snapshot = useSyncExternalStore(subscribe, readSnapshot)
  // The page is shown from this layout until the body unmounts, and the tab's record is written through this body alone.
  useLayoutEffect(
    () => sessions.attach(component.id, {
      viewportId, signal: component.signal, setState: next => actions.setState(next),
    }),
    [sessions, component.id, component.signal, actions, viewportId],
  )
  // The canvas gives the tab the keyboard: the address bar takes it, with its text selected, as a browser's does.
  const focusRequest = component.focusRequest
  useLayoutEffect(() => {
    const receive = (): void => {
      const { seq, taken } = focusRequest.getSnapshot()
      const input = addressInput.current
      if (seq <= taken || input === null) return
      input.focus({ preventScroll: true })
      input.select()
      actions.focusTaken(seq)
    }
    const stop = focusRequest.subscribe(receive)
    receive()
    return stop
  }, [focusRequest, actions])
  // Chromium fires no focus event on the iframe of a cross-origin page: the window is what blurs, and the iframe is
  // what holds the document's focus. So, whenever the window blurs, the body asks whether the keyboard went into its
  // own page; a focus event that does reach the page's element (below) says so by itself.
  const viewport = useRef<HTMLDivElement>(null)
  const claimIfPageTookTheKeyboard = useCallback((): void => {
    const element = viewport.current
    if (element !== null && element.contains(document.activeElement)) actions.claimFocus()
  }, [actions])
  useEffect(() => {
    window.addEventListener('blur', claimIfPageTookTheKeyboard)
    return () => { window.removeEventListener('blur', claimIfPageTookTheKeyboard) }
  }, [claimIfPageTookTheKeyboard])
  const isAddressUnknown = snapshot?.address === 'unknown'
  // The address last asked for stays in the bar, greyed, after the page moved on; only opening it elsewhere is off then.
  const shownUrl = snapshot?.url ?? snapshot?.restoreTarget?.url
  const openableUrl = isAddressUnknown ? undefined : snapshot?.url
  // What the toolbar sends: bound to the session, so the parts that take them need not change each time it draws.
  const toggleSandbox = useCallback((enabled: boolean): void => { session?.setSandbox(enabled) }, [session])
  const restore = useCallback((): void => { session?.restore() }, [session])
  const leaveRefusedPage = useCallback((): void => { session?.leaveRefusedPage() }, [session])
  const reload = useCallback((): void => { session?.reload() }, [session])
  const acceptCertificate = useCallback((refusalId: string): void => { session?.acceptCertificate(refusalId) }, [session])
  const revokeCertificates = useCallback((): void => { session?.revokeCertificates() }, [session])
  const openBeside = useCallback((url: string): void => { session?.openBeside(url) }, [session])
  const [draft, setDraft] = useAddressDraft(shownUrl, snapshot?.addressRevision ?? 0)
  // A tab that just closed keeps its body a moment longer, without a session.
  if (session === undefined || snapshot === undefined) return null
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    session.navigate(draft)
  }
  const openExternally = (): void => {
    if (openableUrl === undefined) return
    window.open(openableUrl, EXTERNAL_WINDOW_TARGET, EXTERNAL_WINDOW_FEATURES)
  }
  const isPlaceholderShown = snapshot.restoreTarget === undefined && snapshot.error === undefined
    && (shownUrl === undefined || snapshot.isLoading)
  const isAccepted = snapshot.hasAcceptedCertificate
  const isWarned = isAccepted || snapshot.error?.kind === 'certificate'
  const warning = isWarned ? <SiteWarning isAccepted={isAccepted} onWarnAgain={revokeCertificates} t={t} /> : undefined
  return (
    <div className={css.root} data-oa-browser=''>
      <form className={css.toolbar} onSubmit={submit}>
        <button type='button' className={css.tool} aria-label={t('back')} title={t('back')} disabled={!snapshot.canGoBack}
          onClick={() => { session.goBack() }}>
          <IconChevronLeftOutlineRegular />
        </button>
        <button type='button' className={css.tool} aria-label={t('forward')} title={t('forward')} disabled={!snapshot.canGoForward}
          onClick={() => { session.goForward() }}>
          <IconChevronRightOutlineRegular />
        </button>
        <button type='button' className={css.tool} aria-label={t('reload')} title={t('reload')}
          disabled={shownUrl === undefined || !snapshot.isAttached} onClick={() => { session.reload() }}>
          <IconRefreshOutlineRegular />
        </button>
        <AddressBar value={draft} isUnknown={isAddressUnknown} warning={warning} inputRef={addressInput} onChange={setDraft} t={t} />
        <button type='button' className={css.tool} aria-label={t('external')} title={t('external')} disabled={openableUrl === undefined}
          onClick={openExternally}>
          <IconRightUpOutlineRegular size={14} />
        </button>
        {snapshot.sandboxEnabled !== undefined && (
          <SandboxToggle sandboxed={snapshot.sandboxEnabled} onToggle={toggleSandbox} t={t} />
        )}
      </form>
      {snapshot.sandboxEnabled === false && <div className={css.sandboxWarning} role='status'>{t('sandbox.warning')}</div>}
      {snapshot.addressFailure !== undefined && (
        <div className={css.failure} role='alert'>{t(`error.${snapshot.addressFailure}`)}</div>
      )}
      {snapshot.isRevocationUnsaved && <div className={css.failure} role='alert'>{t('insecure.unsaved')}</div>}
      <div className={css.content} aria-busy={snapshot.isLoading}>
        {/* The session puts the page's element here; focus reaching it means the user is working in the page. */}
        <div ref={viewport} id={viewportId} className={css.viewport} aria-label={t('kind')} onFocus={() => { actions.claimFocus() }} />
        {snapshot.restoreTarget !== undefined && (
          <section className={css.restore} aria-label={t('restore.previous')}>
            <p className={css.restoreLabel}>{t('restore.previous')}</p>
            <p className={css.restoreTitle}>{snapshot.restoreTarget.title}</p>
            <p className={css.restoreUrl}>{snapshot.restoreTarget.url}</p>
            <Button variant='primary' size='sm' disabled={!snapshot.isAttached} onClick={restore}>
              {t('restore.action')}
            </Button>
          </section>
        )}
        {snapshot.error !== undefined && (
          <LoadFailure error={snapshot.error} address={shownUrl} language={language()} t={t}
            onLeave={leaveRefusedPage} onReload={reload} onProceed={acceptCertificate} onOpen={openBeside} />
        )}
        {isPlaceholderShown && (
          <div className={css.placeholder}>
            <div className={css.start}>{t(shownUrl === undefined ? 'start' : 'loading')}</div>
          </div>
        )}
      </div>
      {isAddressUnknown && <p className={css.limit}>{t('address.unknown')}</p>}
    </div>
  )
}
