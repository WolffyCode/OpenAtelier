/** The top of the Overview page: the host by its picture and name, how its link does, and what computer it is. */
import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { HostComputer, HostLink, HostLook } from '@openatelier/hosts/client/contract'
import { SettingsButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { HostRow } from './host-rows.ts'
import { computerText, STATE_WORDS, wayText, type HostTranslate } from './host-words.ts'
import { hostColorStyle, HostDot } from './HostTile.tsx'
import { LookMenu } from './LookMenu.tsx'
import css from './HostHero.module.css'

const MAX_NAME_LENGTH = 60
const SECOND_MS = 1000

interface NameProps {
  readonly name: string
  readonly onRename: (name: string) => void
  readonly t: HostTranslate
}

/** The name, which its pencil turns into a field: ↩ and leaving it take what is typed, Escape gives it up. */
function Name({ name, onRename, t }: NameProps) {
  const [typed, setTyped] = useState<string>()
  const pencil = useRef<HTMLButtonElement>(null)
  const isEditing = typed !== undefined
  const wasEditing = useRef(false)
  useEffect(() => {
    if (wasEditing.current && !isEditing) pencil.current?.focus()
    wasEditing.current = isEditing
  }, [isEditing])
  if (!isEditing) {
    return <div className={css.name}>
      <b title={name}>{name}</b>
      <button ref={pencil} type="button" aria-label={t('rename')} title={t('rename')} onClick={() => { setTyped(name) }}>
        <Icon name="general/edit" size={16} />
      </button>
    </div>
  }
  const settle = (): void => {
    setTyped(undefined)
    onRename(typed)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    const settles = event.key === 'Enter'
    if (event.nativeEvent.isComposing || (!settles && event.key !== 'Escape')) return
    event.preventDefault()
    if (settles) settle()
    else setTyped(undefined)
  }
  /** Another window taking the keyboard is no end of typing. */
  const onBlur = ({ relatedTarget }: FocusEvent): void => { if (relatedTarget !== null) settle() }
  return <input className={css.field} aria-label={t('name')} maxLength={MAX_NAME_LENGTH} value={typed} autoFocus onKeyDown={onKeyDown} onBlur={onBlur}
    onFocus={({ target }) => { target.select() }} onChange={({ target }) => { setTyped(target.value) }} />
}

/** Whole seconds until a time, counting down. */
function useSecondsUntil(time: number | undefined): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (time === undefined) return undefined
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, SECOND_MS)
    return () => { clearInterval(timer) }
  }, [time])
  return time === undefined ? 0 : Math.max(0, Math.ceil((time - now) / SECOND_MS))
}

function Waiting({ children }: { readonly children: ReactNode }) {
  return <><span className={css.spinner} aria-hidden="true" />{children}</>
}

function LinkLine({ status, isRestarting, language, t }: {
  readonly status: HostRow['status']
  readonly isRestarting: boolean
  readonly language: string
  readonly t: HostTranslate
}) {
  const seconds = useSecondsUntil('nextAt' in status ? status.nextAt : undefined)
  if (isRestarting) return <Waiting>{t('restarting')}</Waiting>
  switch (status.state) {
    case 'connected': {
      const latency = status.latencyMs === undefined ? '' : ` · ${t('latency', { ms: status.latencyMs })}`
      return <><HostDot state="connected" />{t('connected')}{latency}</>
    }
    case 'starting':
    case 'reconnecting':
      return <Waiting>{status.attempt === undefined ? t(STATE_WORDS[status.state]) : t('retryAt', { attempt: status.attempt, seconds })}</Waiting>
    case 'failed': {
      const { lastConnectedAt } = status
      const time = lastConnectedAt === undefined
        ? undefined : new Date(lastConnectedAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
      return <><HostDot state="failed" /><span className={css.bad}>{t('failed')}</span>{time !== undefined && ` · ${t('lastConnected', { time })}`}</>
    }
  }
}

/** What the top of the page shows and does. */
export interface HostHeroProps {
  readonly host: HostRow
  /** What is known of its computer. */
  readonly computer: HostComputer | undefined
  readonly link: HostLink | undefined
  /** The application is about to close. */
  readonly isRestarting: boolean
  readonly onChange: (change: Partial<HostLook>) => void
  readonly onRestart: () => void
  /** The interface language, for writing a time. */
  readonly language: string
  readonly t: HostTranslate
}

/**
 * Draw the top of the page.
 * @param props - the host, its computer and link, what the user can do and the copy.
 * @returns the block.
 */
export function HostHero({ host, computer, link, isRestarting, onChange, onRestart, language, t }: HostHeroProps) {
  const { state } = host.status
  const rename = useCallback((name: string): void => { onChange({ name }) }, [onChange])
  const retry = useCallback((): void => { link?.reconnect() }, [link])
  const isDown = state !== 'connected' && !isRestarting
  // Another host that is being connected to for the first time only has to be waited for.
  const canRetry = isDown && link !== undefined && (host.isLocal || state === 'failed')
  return <section className={css.hero} style={hostColorStyle(host.color)} data-oa-host-link={state}>
    <LookMenu host={host} onChange={onChange} t={t} />
    <div className={css.words}>
      <Name name={host.name} onRename={rename} t={t} />
      <div className={css.link} role="status">
        <LinkLine status={host.status} isRestarting={isRestarting} language={language} t={t} />
        <span className={css.way}>{wayText(host.way, t)}</span>
      </div>
      {computer !== undefined && <p>{computerText(computer)}</p>}
    </div>
    {canRetry && <SettingsButton isSoft onClick={retry}>{t(host.isLocal ? 'tryNow' : 'reconnect')}</SettingsButton>}
    {canRetry && link.restart !== undefined && <SettingsButton onClick={onRestart}>{t('restartHost')}</SettingsButton>}
  </section>
}
