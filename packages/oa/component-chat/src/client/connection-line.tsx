/** Above the input: the window lost its host and tries again, and for a moment that it is back. */
import { useEffect, useRef, useState } from 'react'
import { ConnectionIndicator, type ConnectionIndicatorState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import css from './ConnectionLine.module.css'

/** How long it says that the host is back. */
const RECOVERED_MS = 2000

/** What the plugin gives the line. */
export interface ConnectionLineInjected {
  readonly hooks: { readonly link: HostObservable<HostLinkStatus> }
  readonly reconnect: () => void
}

/** Props of the line. */
export type ConnectionLineProps = PropsRuntime<'conversation.input.dock'> & InjectFace<ConnectionLineInjected> & PropsLocale<'oaChat'>

const SHOWN: Readonly<Partial<Record<HostLinkStatus['state'], ConnectionIndicatorState>>> = {
  reconnecting: 'connecting', failed: 'disconnected',
}

/**
 * Draw the state of the link while it is not as it should be.
 * @param props - the link, how to try again and the copy of this package.
 * @returns the line.
 */
export function ConnectionLine({ useLink, reconnect, t }: ConnectionLineProps) {
  const lost = useLink(link => SHOWN[link.state])
  const [isBack, setBack] = useState(false)
  const wasLost = useRef(false)
  useEffect(() => {
    const isRecovery = wasLost.current && lost === undefined
    wasLost.current = lost !== undefined
    setBack(isRecovery)
    if (!isRecovery) return undefined
    const timer = setTimeout(() => { setBack(false) }, RECOVERED_MS)
    return () => { clearTimeout(timer) }
  }, [lost])
  return <div className={css.line} data-oa-reconnect="">
    <ConnectionIndicator state={lost ?? (isBack ? 'recovered' : undefined)} onReconnect={reconnect}
      disconnectedLabel={t('connection.error')} connectingLabel={t('connection.connecting')} recoveredLabel={t('connection.connected')}
      reconnectActionLabel={t('connection.reconnect')} restartActionLabel={t('connection.restart')} />
  </div>
}
