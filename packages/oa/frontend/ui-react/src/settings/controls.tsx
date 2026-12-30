/** The controls at the end of a row that set a value: a list to pick from and a switch. */
import { useCallback, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon } from '../Icon.tsx'
import { Menu } from '../primitives/Menu.tsx'
import css from './SettingsParts.module.css'

interface SettingsSelectProps<Value extends string> {
  /** What is set, for assistive technology: the row's name. */
  readonly label: string
  readonly value: Value
  readonly options: readonly { readonly value: Value; readonly label: string }[]
  readonly onPick: (value: Value) => void
}

/** The value picked, which opens the list of all. */
export function SettingsSelect<Value extends string>({ label, value, options, onPick }: SettingsSelectProps<Value>) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  const pick = useCallback((id: string) => {
    close()
    const chosen = options.find(option => option.value === id)
    if (chosen && chosen.value !== value) onPick(chosen.value)
  }, [close, options, value, onPick])
  const shown = options.find(option => option.value === value)?.label ?? ''
  function openFromKeys(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    setOpen(true)
  }
  const field = <button type="button" className={css.select} aria-label={`${label}: ${shown}`} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={() => { setOpen(!isOpen) }} onKeyDown={openFromKeys}>
    <span>{shown}</span><Icon name="lucide/chevron-down" size={14} />
  </button>
  return <Menu open={isOpen} autoFocus minWidthFromAnchor anchor={field} className={css.selectAnchor} listClassName={css.menu}
    items={options.map(option => ({ id: option.value, label: option.label, checked: option.value === value }))}
    onSelect={pick} onClose={close} />
}

interface SettingsSwitchProps {
  /** What is switched, for assistive technology: the row's name. */
  readonly label: string
  readonly isOn: boolean
  /** The press has its own `nativeEvent`, which who manages plugins has to show. */
  readonly onChange: (isOn: boolean, press: MouseEvent<HTMLButtonElement>) => void
  readonly isDisabled?: boolean
}

export function SettingsSwitch({ label, isOn, onChange, isDisabled = false }: SettingsSwitchProps) {
  return <button type="button" role="switch" className={css.switch} aria-checked={isOn} aria-label={label} disabled={isDisabled}
    onClick={(event) => { onChange(!isOn, event) }} />
}
