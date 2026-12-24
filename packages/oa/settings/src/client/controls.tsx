/** The controls at the end of a row that set a value: a list to pick from, a switch and a number. */
import { useCallback, useState, type KeyboardEvent } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import css from './SettingsParts.module.css'

/** One value to pick. */
export interface SettingsSelectOption<Value extends string> {
  readonly value: Value
  readonly label: string
  /** Said in grey at its end in the list. */
  readonly note?: string
  /** Stands before it, in the list and while it is picked. */
  readonly icon?: IconName
  /** It cannot be picked, for this reason, said at its end. */
  readonly unavailable?: string
  /** A line stands over it in the list. */
  readonly startsGroup?: boolean
}

/** A list to pick one value from. */
export interface SettingsSelectProps<Value extends string> {
  /** What is set, for assistive technology: the row's name. */
  readonly label: string
  readonly value: Value
  readonly options: readonly SettingsSelectOption<Value>[]
  readonly onPick: (value: Value) => void
  /** Shown in place of the picked option's name while the list is closed. */
  readonly shownLabel?: string
  readonly isDisabled?: boolean
}

function menuEntries(options: readonly SettingsSelectOption<string>[], picked: string): readonly MenuEntry[] {
  return options.flatMap(({ value, label, note, icon, unavailable, startsGroup }): readonly MenuEntry[] => {
    const entry: MenuEntry = {
      id: value, label, note, checked: value === picked, disabled: unavailable !== undefined, disabledReason: unavailable,
      ...icon === undefined ? {} : { icon: <Icon name={icon} size={16} /> },
    }
    return startsGroup === true ? [{ type: 'separator', id: `before-${value}` }, entry] : [entry]
  })
}

/**
 * Draw the value picked, which opens the list.
 * @param props - the values, the one picked and what picking does.
 * @returns the control.
 */
export function SettingsSelect<Value extends string>(
  { label, value, options, onPick, shownLabel, isDisabled = false }: SettingsSelectProps<Value>,
) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const pick = useCallback((id: string): void => {
    close()
    const chosen = options.find(option => option.value === id)
    if (chosen !== undefined && chosen.value !== value) onPick(chosen.value)
  }, [close, options, value, onPick])
  const picked = options.find(option => option.value === value)
  const shown = shownLabel ?? picked?.label ?? ''
  const openFromKeys = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    setOpen(true)
  }
  const field = <button type="button" className={css.select} aria-label={`${label}: ${shown}`} aria-haspopup="menu" aria-expanded={isOpen}
    disabled={isDisabled} onClick={() => { setOpen(!isOpen) }} onKeyDown={openFromKeys}>
    <span>{picked?.icon !== undefined && <Icon name={picked.icon} size={16} />}{shown}</span><Icon name="lucide/chevron-down" size={14} />
  </button>
  return <Menu open={isOpen} portal autoFocus minWidthFromAnchor anchor={field} className={css.selectAnchor} listClassName={css.menu}
    items={menuEntries(options, value)} onSelect={pick} onClose={close} />
}

/** Something on or off. */
export interface SettingsSwitchProps {
  /** What is switched, for assistive technology: the row's name. */
  readonly label: string
  readonly isOn: boolean
  readonly onChange: (isOn: boolean) => void
  readonly isDisabled?: boolean
}

/**
 * Draw a switch.
 * @param props - its state and what a press asks for.
 * @returns the switch.
 */
export function SettingsSwitch({ label, isOn, onChange, isDisabled = false }: SettingsSwitchProps) {
  return <button type="button" role="switch" className={css.switch} aria-checked={isOn} aria-label={label} disabled={isDisabled}
    onClick={() => { onChange(!isOn) }} />
}

/** A whole number typed in. */
export interface SettingsNumberProps {
  /** What is set, for assistive technology: the row's name. */
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max: number
  /** Stands in the field after the number, such as `px`. */
  readonly unit: string
  /** Called when the field is left or ↩ is pressed, with a number within the bounds that is not `value`. */
  readonly onSet: (value: number) => void
  readonly isDisabled?: boolean
}

/**
 * Draw a field for a number: typed, or stepped with ↑ and ↓. Escape gives up on what was typed.
 * @param props - the number, its bounds and what setting it does.
 * @returns the field.
 */
export function SettingsNumber({ label, value, min, max, unit, onSet, isDisabled = false }: SettingsNumberProps) {
  const [typed, setTyped] = useState<string>()
  const within = (wanted: number): number => Math.min(max, Math.max(min, wanted))
  const settle = (): void => {
    setTyped(undefined)
    const wanted = Number.parseInt(typed ?? '', 10)
    if (Number.isNaN(wanted) || within(wanted) === value) return
    onSet(within(wanted))
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') settle()
    if (event.key === 'Escape' && typed !== undefined) {
      event.preventDefault()
      setTyped(undefined)
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const now = Number.parseInt(typed ?? '', 10)
    const step = event.key === 'ArrowUp' ? 1 : -1
    setTyped(String(within((Number.isNaN(now) ? value : now) + step)))
  }
  return <label className={css.number}>
    <input type="text" inputMode="numeric" role="spinbutton" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      value={typed ?? String(value)} disabled={isDisabled} onKeyDown={onKeyDown} onBlur={settle}
      onChange={(event) => { setTyped(event.target.value.replace(/\D/gu, '')) }} />
    <span>{unit}</span>
  </label>
}
