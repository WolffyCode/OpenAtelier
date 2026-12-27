/** The picture and color of a host, which a press on its tile offers to change. */
import { useCallback, useState, type KeyboardEvent } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { HOST_ICONS, type HostEntry, type HostLook } from '@openatelier/hosts/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { PALETTE_NAMES } from '@openatelier/ui-brand/client/palette'
import type { HostTranslate } from './host-words.ts'
import { HOST_PICTURES, hostColorStyle, HostTile } from './HostTile.tsx'
import css from './LookMenu.module.css'

/** ← and → go along a row of choices; ↑ and ↓, which the menu itself takes, go through all of them. */
function walkSideways(event: KeyboardEvent<HTMLElement>): void {
  const isRight = event.key === 'ArrowRight'
  if (!isRight && event.key !== 'ArrowLeft') return
  event.preventDefault()
  event.stopPropagation()
  const { activeElement } = event.currentTarget.ownerDocument
  const next = isRight ? activeElement?.nextElementSibling : activeElement?.previousElementSibling
  if (next instanceof HTMLElement) next.focus()
}

/**
 * Draw the tile with its menu.
 * @param props - the host, changing its look and the copy.
 * @returns the tile.
 */
export function LookMenu({ host, onChange, t }: {
  readonly host: HostEntry
  readonly onChange: (change: Partial<HostLook>) => void
  readonly t: HostTranslate
}) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const pick = (change: Partial<HostLook>): void => {
    close()
    onChange(change)
  }
  const tile = <button type="button" className={css.tile} style={hostColorStyle(host.color)} aria-label={t('look')} title={t('look')}
    aria-haspopup="menu" aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
    <HostTile className={css.picture} icon={host.icon} color={host.color} size="large" />
  </button>
  return <Menu open={isOpen} portal autoFocus anchor={tile} listClassName={css.menu} onClose={close}>
    <div className={css.choices} role="group" onKeyDown={walkSideways}>
      {HOST_ICONS.map(icon => <button key={icon} type="button" role="menuitemradio" aria-checked={icon === host.icon} aria-label={t(`icon.${icon}`)}
        title={t(`icon.${icon}`)} onClick={() => { pick({ icon }) }}><Icon name={HOST_PICTURES[icon]} size={18} /></button>)}
    </div>
    <div className={css.choices} role="group" data-colors="" onKeyDown={walkSideways}>
      {PALETTE_NAMES.map((color, index) => <button key={color} type="button" role="menuitemradio" aria-checked={color === host.color}
        aria-label={t('color', { number: index + 1 })} style={hostColorStyle(color)} onClick={() => { pick({ color }) }}><i /></button>)}
    </div>
  </Menu>
}
