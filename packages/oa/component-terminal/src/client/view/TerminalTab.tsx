/**
 * The body of a terminal tab: the terminal's status line, its screen and its failures, as the DSH sidebar terminal
 * shows them. It subscribes to the terminal's model and sends it commands; what to show is the model's. Taken over
 * from the DSH sidebar terminal's body, which lives on in its own package; what changed is where the terminal, its
 * visibility and its keyboard come from (the canvas tab), that 「新建终端」 opens the new terminal in the same tab,
 * and that nothing of the Agent terminals (badges, handing back) is here.
 * @module
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, IconPlusOutlineRegular, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComponentLook } from '@deepseek-ai/dsh-client-ui-theme/client'
import { TERMINAL_KIND, type TerminalId, type TerminalState } from '../contract.ts'
import type { TerminalTabs } from '../tabs.ts'
import css from './terminal.module.css'
import { useObserved } from '@openatelier/canvas/client/use-observed'

/** The terminal screen is a separate chunk: xterm.js and FitAddon stay out of what every window loads first. */
const TerminalScreen = lazy(async () => ({ default: (await import('./TerminalScreen.tsx')).TerminalScreen }))

/** What the registration hands the body besides the canvas's own props. */
export interface TerminalInjected {
  readonly tabs: TerminalTabs
  readonly hooks: { readonly look: HostObservable<ComponentLook> }
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo' | 'useTheme'> & PropsLocale<'oaTerminal'> & InjectFace<TerminalInjected>

/** A button with the plus, for the status line and for the terminal that is gone. */
function NewTerminalButton({ size, onClick, label }: { readonly size: 'md' | 'sm'; readonly onClick: () => void; readonly label: string }): ReactNode {
  return <Button variant="primary" size={size}
    icon={<span className={css.actionIcon} aria-hidden="true"><IconPlusOutlineRegular /></span>} onClick={onClick}>
    {label}
  </Button>
}

/** The command the shell showed no prompt for, offered to be copied; copied once, the line has served and goes. */
function UnwrittenPrefill({ command, t }: { readonly command: string } & PropsLocale<'oaTerminal'>): ReactNode {
  const { copied, onCopy } = useClipboardCopy(command)
  const [wasCopied, setWasCopied] = useState(false)
  useEffect(() => { if (copied) setWasCopied(true) }, [copied])
  if (wasCopied && !copied) return null
  return <div className={css.status} role="status" data-oa-unwritten-prefill>
    {t('prefill.unwritten')}
    <Button variant="outline" size="sm" onClick={onCopy}>{t(copied ? 'prefill.copied' : 'prefill.copy')}</Button>
  </div>
}

/**
 * Draw a terminal tab.
 * @param props - the canvas's hook for the tab, the theme, the terminal tabs and the dictionary.
 * @returns the terminal as it is now.
 */
export function TerminalTab({ useComponentInfo, useTheme, useLook, tabs, t }: Props): ReactNode {
  const info = useComponentInfo<typeof TERMINAL_KIND>()
  const theme = useTheme(value => value)
  const look = useLook(value => value)
  const { component, actions } = info
  const stateOfTab = component.state
  // The canvas's ways into this tab, as callbacks of their own: the ones on `actions` are methods of that object.
  const writeState = useCallback((next: TerminalState) => actions.setState(next), [actions])
  const focusTaken = useCallback((seq: number) => { actions.focusTaken(seq) }, [actions])
  const claimFocus = useCallback(() => { actions.claimFocus() }, [actions])
  const session = useMemo(() => tabs.sessionOf(stateOfTab), [tabs, stateOfTab.place, stateOfTab.terminalId])
  const model = session.view
  const state = useObserved(model.state)
  const visible = useObserved(component.visible)
  const focusRequest = useObserved(component.focusRequest)
  // Mounted, the body attaches to the terminal's output; unmounted, it only lets go, and the process goes on.
  useEffect(() => model.mount(), [model])
  // The terminal of this tab is gone; a new one takes its place, through the same opening as every terminal.
  // The terminal 「新建终端」 made is to take the keyboard as soon as its screen can: the person asked for it in this
  // tab, where the canvas asks for a tab it makes itself.
  const [keyboardFor, setKeyboardFor] = useState<TerminalId | undefined>(undefined)
  const newTerminal = useCallback((): void => {
    void tabs.replace(stateOfTab, writeState).then((opened) => {
      if (opened !== undefined) setKeyboardFor(opened)
    }).catch((error: unknown) => {
      console.error('terminal: a new terminal could not be opened in the tab', error)
    })
  }, [tabs, stateOfTab, writeState])
  const connectTerminal = useCallback((): void => { model.connect() }, [model])
  const refreshTerminal = useCallback((): void => { void model.refresh() }, [model])
  if (state.issue === 'missingTerminal') {
    return <section className={css.root} data-oa-terminal='missing'>
      <div className={css.empty}>
        <svg width="36" height="36" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <rect x="3" y="5" width="22" height="19" rx="3" fill="#17191d" />
          <path d="m8 10 4 4-4 4M15 18h5" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className={css.emptyMessage} role="alert">{t('missingTerminal')}</p>
        <NewTerminalButton size="md" onClick={newTerminal} label={t('new')} />
      </div>
    </section>
  }
  let error: string | undefined
  if (state.phase !== 'disconnected') {
    if (state.issue === undefined) error = state.error ?? state.info?.error
    else error = t(state.issue)
  }
  let status: string | undefined
  if (state.phase === 'idle' || state.phase === 'loading') status = t('loading')
  else if (state.phase === 'creating' || state.phase === 'connecting' || state.phase === 'disconnected') status = t(state.phase)
  else if (state.info?.state === 'exited') status = t('exited', { code: String(state.info.exitCode ?? '—') })
  else if (state.info?.state === 'failed') status = t('unavailable')
  else if (state.phase === 'closed') status = t('closed')
  const ended = state.info?.state === 'exited' || state.phase === 'closed'
  const retry = !ended && (state.phase === 'failed' || state.phase === 'disconnected')
  const readOnly = state.phase === 'connected' && state.info?.state === 'running' && !state.writable
  // Asked of a terminal the Host has said nothing of yet; a lost connection is named as one.
  const retryKey = state.phase === 'disconnected' ? 'reconnect' : 'retry'
  return (
    <section className={css.root} data-oa-terminal={state.phase}>
      {(status !== undefined || retry || readOnly) && <div className={css.status} role="status">
        {status}
        {readOnly && <>{t('readonly')} <Button variant="outline" size="sm" onClick={connectTerminal}>{t('control')}</Button></>}
        {retry && (state.info === undefined
          ? <Button variant="outline" size="sm" onClick={refreshTerminal}>{t(retryKey)}</Button>
          : <Button variant="outline" size="sm" onClick={connectTerminal}>{t('reconnect')}</Button>)}
        {ended && <NewTerminalButton size="sm" onClick={newTerminal} label={t('new')} />}
      </div>}
      {state.info?.unwrittenPrefill !== undefined
        && <UnwrittenPrefill key={state.info.id} command={state.info.unwrittenPrefill} t={t} />}
      {state.info !== undefined && <Suspense fallback={null}><TerminalScreen state={state} model={model} visible={visible} label={t('kind')}
        theme={theme} look={look} focusRequest={focusRequest} focusTaken={focusTaken} claimFocus={claimFocus}
        wantsKeyboard={keyboardFor === stateOfTab.terminalId} /></Suspense>}
      {error !== undefined && <p className={css.error} role="alert">{t('failed', { message: error })}</p>}
    </section>
  )
}
