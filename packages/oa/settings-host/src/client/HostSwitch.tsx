/** Which host the settings show, at the end of the row that heads the host pages; a press lists the hosts there are. */
import { useCallback, useRef, useState } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type {} from '@openatelier/settings/client/contract'
import type { HostRow } from './host-rows.ts'
import { STATE_WORDS, wayText, type HostTranslate } from './host-words.ts'
import { HostDot, HostTile } from './HostTile.tsx'
import css from './HostSwitch.module.css'

/** With more hosts than these the list has a search field. */
const HOSTS_WITHOUT_SEARCH = 8
const ADD = 'add'

/** What stands at the end of a host's row: how fast it answers, or that it cannot be used now. */
function noteOf({ status }: HostRow, t: HostTranslate): string | undefined {
  if (status.state !== 'connected') return t(STATE_WORDS[status.state])
  return status.latencyMs === undefined ? undefined : t('latency', { ms: status.latencyMs })
}

function matches(host: HostRow, query: string, t: HostTranslate): boolean {
  return `${host.name} ${wayText(host.way, t)}`.toLowerCase().includes(query.trim().toLowerCase())
}

function entryOf(host: HostRow, shownId: string, t: HostTranslate): MenuEntry {
  const { id, name, icon, color, way, status } = host
  return {
    id, note: noteOf(host, t), checked: id === shownId,
    label: <span className={css.host} title={name}>
      <HostTile icon={icon} color={color} size="small" state={status.state} />
      <span className={css.words}><b>{name}</b><small>{wayText(way, t)}</small></span>
    </span>,
  }
}

type SwitchProps = PropsRuntime<'oa.settings.host'> & PropsLocale<'oaHost'> & InjectFace<{
  /** Ask for a host to add. */
  add: () => void
  hooks: { hosts: HostObservable<readonly HostRow[]> }
}>

/**
 * Draw the switch.
 * @param props - the host shown, all hosts, turning to one and the copy.
 * @returns the button with its list.
 */
export function HostSwitch({ hostId, showHost, add, useHosts, t }: SwitchProps) {
  const hosts = useHosts(rows => rows)
  const [isOpen, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  /** The list opens under the whole row, not under the name at its end. */
  const row = useRef<HTMLElement | null>(null)
  const bindButton = useCallback((element: HTMLButtonElement | null): void => {
    button.current = element
    row.current = element?.closest<HTMLElement>('[role="treeitem"]') ?? element
  }, [])
  const close = useCallback((): void => {
    setOpen(false)
    setQuery('')
  }, [])
  const pick = useCallback((id: string): void => {
    close()
    // What opens next gives the keyboard back to the button when it closes.
    button.current?.focus()
    const picked = hosts.find(host => host.id === id)
    if (picked !== undefined) showHost(picked.id)
    else if (id === ADD) add()
  }, [close, hosts, showHost, add])
  const shown = hosts.find(host => host.id === hostId)
  if (shown === undefined) return null
  const words = { name: shown.name, status: t(STATE_WORDS[shown.status.state]) }
  const field = <button ref={bindButton} type="button" className={css.switch} aria-label={t('switch', words)} title={t('switch.hint', words)}
    aria-haspopup="menu" aria-expanded={isOpen} data-oa-host-switch="" onClick={() => { setOpen(!isOpen) }}>
    <HostDot state={shown.status.state} /><span>{shown.name}</span><Icon name="lucide/chevrons-up-down" size={12} />
  </button>
  const search = hosts.length > HOSTS_WITHOUT_SEARCH
    ? { label: t('find'), value: query, onChange: setQuery, emptyMessage: t('find.none') }
    : undefined
  return <Menu open={isOpen} portal autoFocus anchor={field} anchorRef={row} listClassName={css.list} search={search}
    items={hosts.filter(host => matches(host, query, t)).map(host => entryOf(host, hostId, t))}
    footer={[{ id: ADD, label: t('add'), icon: <Icon name="lucide/plus" size={16} /> }]} onSelect={pick} onClose={close} />
}
