/** How DeepSeek's agent works in new conversations, and the menu that changes it. This one holds already. */
import { useCallback, useState } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { Words } from './part-props.ts'
import css from './Presets.module.css'
import type { WorkMode } from './work-modes.ts'

/**
 * Draw the mode as a small button.
 * @param props - the modes, what picking one does, and the copy.
 * @returns the button; nothing while no mode is the default.
 */
export function WorkModePicker({ modes, onPick, t }: {
  readonly modes: readonly WorkMode[]
  readonly onPick: (id: string) => void
  readonly t: Words
}) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const current = modes.find(({ isDefault }) => isDefault)
  if (current === undefined) return null
  const button = <button type="button" className={css.mode} aria-label={`${t('mode.label')} ${current.name}`} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={() => { setOpen(!isOpen) }}>
    <i>{t('mode.prefix')}</i>{current.name}<Icon name="lucide/chevron-down" size={10} />
  </button>
  return <Menu open={isOpen} portal autoFocus anchor={button} className={css.anchor} listClassName={css.menu} onClose={close}>
    <p>{t('mode.title')}</p>
    <div className={css.choices} role="group" aria-label={t('mode.title')} data-full="">
      {modes.map(({ id, name, description, isDefault }) => <button key={id} type="button" role="menuitemradio" aria-checked={isDefault} className={css.choice}
        onClick={() => {
          close()
          onPick(id)
        }}>
        <span><b>{name}</b><small>{description}</small></span>
        {isDefault && <Icon name="lucide/check" size={14} />}
      </button>)}
    </div>
  </Menu>
}
