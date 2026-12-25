/** The role something begins with, and the menu that changes it. */
import { useCallback, useState, type ReactNode } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { PluginTile, type PluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { PresetPartProps } from './part-props.ts'
import css from './Presets.module.css'
import { RoleMark, roleStyle, RoleTile } from './RoleTile.tsx'
import type { ShownRole } from './roles-model.ts'

/** So many roles are one under another; more stand side by side. */
const ONE_COLUMN = 6
const TILE = 30
const FOLLOW: PluginIcon = { glyph: 'lucide/rotate-ccw', color: 'graphite' }

/** How a role is drawn: in grey where it only follows. */
type ChipLook = 'own' | 'follows' | 'default'

function ChipContent({ role }: { readonly role: ShownRole }) {
  return <><RoleMark role={role} /><span>{role.name}</span></>
}

/** Draw a role that is set and cannot be changed right here. */
export function RoleChip({ role }: { readonly role: ShownRole }) {
  return <span className={css.chip} data-look="own" style={roleStyle(role)}><ChipContent role={role} /></span>
}

interface ChoiceProps {
  /** Undefined to follow. */
  readonly id: RoleId | undefined
  readonly tile: ReactNode
  readonly name: string
  readonly about: string
  readonly isPicked: boolean
  readonly onPick: (id: RoleId | undefined) => void
}

function Choice({ id, tile, name, about, isPicked, onPick }: ChoiceProps) {
  return <button type="button" role="menuitemradio" aria-checked={isPicked} className={css.choice} onClick={() => { onPick(id) }}>
    {tile}
    <span><b>{name}</b>{about !== '' && <small>{about}</small>}</span>
    {isPicked && <Icon name="lucide/check" size={14} />}
  </button>
}

/** What is picked and for whom. */
export interface RolePickerProps extends PresetPartProps {
  readonly heading: string
  /** What the button says to assistive technology; its role's name when left out. */
  readonly state?: string
  readonly role: ShownRole
  readonly look: ChipLook
  /** What following means here; left out where there is nothing to follow. */
  readonly follow?: string
  /** Undefined to follow. */
  readonly onPick: (id: RoleId | undefined) => void
}

/**
 * Draw the role as a button, with the roles to pick from under it once it is pressed.
 * @param props - the role, what else there is, and what picking does.
 * @returns the button.
 */
export function RolePicker({ heading, state, role, look, follow, onPick, view, model, t }: RolePickerProps) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const roles = view.roles.roles ?? []
  const pick = useCallback((id: RoleId | undefined): void => {
    close()
    onPick(id)
  }, [close, onPick])
  const manage = (): void => {
    close()
    model.showRoles()
  }
  const button = <button type="button" className={css.chip} data-look={look} style={roleStyle(role)} title={role.name} aria-label={state}
    aria-haspopup="menu" aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
    <ChipContent role={role} /><Icon name="lucide/chevron-down" size={12} />
  </button>
  return <Menu open={isOpen} portal autoFocus align="end" anchor={button} className={css.anchor} listClassName={css.menu} onClose={close}>
    <p>{heading}</p>
    <div className={css.choices} role="group" aria-label={heading} data-wide={roles.length > ONE_COLUMN ? '' : undefined}>
      {follow !== undefined && <Choice id={undefined} tile={<PluginTile icon={FOLLOW} size={TILE} />} name={t('pick.follow')} about={follow}
        isPicked={look === 'follows'} onPick={pick} />}
      {roles.map(known => <Choice key={known.id} id={known.id} tile={<RoleTile role={known} size={TILE} />} name={known.name}
        about={known.description} isPicked={look !== 'follows' && known.id === role.id} onPick={pick} />)}
    </div>
    <button type="button" role="menuitem" className={css.manage} onClick={manage}>{t('pick.manage')}</button>
  </Menu>
}
