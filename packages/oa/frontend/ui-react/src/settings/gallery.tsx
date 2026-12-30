/** What a page that lists cards is made of: the bar over them, what narrows the list, and what stands where there is none. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Menu, type MenuEntry } from '../primitives/Menu.tsx'
import { Icon, type IconName } from '../Icon.tsx'
import css from './SettingsGallery.module.css'

const MINUTE_MS = 60_000

/** One side of a page. */
export interface SettingsTab {
  readonly id: string
  readonly name: string
  readonly count?: number
}

/** A switch between a few sides. */
export interface SettingsTabsProps<Id extends string> {
  /** What it switches, for assistive technology. */
  readonly label?: string
  readonly tabs: readonly (SettingsTab & { readonly id: Id })[]
  readonly shown: Id
  readonly onPick: (id: Id) => void
}

/**
 * Draw a switch between a few sides.
 * @param props - the sides and the one shown.
 * @returns the switch.
 */
function SettingsTabs<Id extends string>({ label, tabs, shown, onPick }: SettingsTabsProps<Id>) {
  return <div className={css.tabs} role="tablist" aria-label={label}>
    {tabs.map(({ id, name, count }) => <button key={id} type="button" role="tab" aria-selected={id === shown} onClick={() => { onPick(id) }}>
      {name}{count !== undefined && <small>{count}</small>}
    </button>)}
  </div>
}

/** The bar. */
export interface SettingsBarProps extends Pick<SettingsTabsProps<string>, 'tabs' | 'shown' | 'onPick'> {
  /** Stands at its end. */
  readonly children: ReactNode
}

/**
 * Draw the bar, which stays at the top while the page scrolls.
 * @param props - the sides of the page and what stands at the end.
 * @returns the bar.
 */
export function SettingsBar({ tabs, shown, onPick, children }: SettingsBarProps) {
  return <div className={css.bar}>
    <SettingsTabs tabs={tabs} shown={shown} onPick={onPick} />
    {children}
  </div>
}

/**
 * How many whole minutes ago something was, counting on while the page is open.
 * @param moment - when it was, in ms; undefined while it was not.
 * @returns the minutes; undefined for no moment.
 */
export function useMinutesSince(moment: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, MINUTE_MS)
    return () => { clearInterval(timer) }
  }, [moment])
  return moment === undefined ? undefined : Math.max(0, Math.floor((now - moment) / MINUTE_MS))
}

/** Looking for something newer. */
export interface SettingsRefreshProps {
  /** When that was last done. */
  readonly words: string
  readonly label: string
  readonly isTurning: boolean
  readonly isDisabled?: boolean
  readonly onRefresh: () => void
}

/**
 * Draw when something newer was last looked for, and the button that looks again.
 * @param props - its words and what a press does.
 * @returns both.
 */
export function SettingsRefresh({ words, label, isTurning, isDisabled = false, onRefresh }: SettingsRefreshProps) {
  return <>
    <span className={css.checked} role="status">{words}</span>
    <button type="button" className={css.refresh} title={label} aria-label={label} data-turning={isTurning ? '' : undefined}
      disabled={isDisabled} onClick={onRefresh}><Icon name="general/refresh" size={16} /></button>
  </>
}

/** The ways to add something. */
export interface SettingsAddButtonProps {
  readonly label: string
  readonly items: readonly MenuEntry[]
  readonly isDisabled?: boolean
  readonly onPick: (id: string) => void
}

/**
 * Draw a button that opens the ways to add something.
 * @param props - its words, the ways and what picking one does.
 * @returns the button.
 */
export function SettingsAddButton({ label, items, isDisabled = false, onPick }: SettingsAddButtonProps) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const pick = useCallback((id: string): void => {
    setOpen(false)
    onPick(id)
  }, [onPick])
  const button = <button type="button" className={css.add} aria-haspopup="menu" aria-expanded={isOpen} disabled={isDisabled}
    onClick={() => { setOpen(!isOpen) }}>
    <Icon name="lucide/plus" size={16} />{label}<Icon name="lucide/chevron-down" size={13} />
  </button>
  return <Menu open={isOpen} autoFocus align="end" anchor={button} onClose={close} items={items} onSelect={pick} />
}

/** A field that finds by typing. */
export interface SettingsFinderProps {
  readonly label: string
  readonly query: string
  readonly onChange: (query: string) => void
  /** Stands beside it. */
  readonly children?: ReactNode
}

/**
 * Draw the field; Escape empties it before it closes anything.
 * @param props - what is typed and what typing does.
 * @returns the field.
 */
export function SettingsFinder({ label, query, onChange, children }: SettingsFinderProps) {
  return <div className={css.finder}>
    <label><Icon name="lucide/search" size={16} />
      <input type="text" role="searchbox" aria-label={label} placeholder={label} value={query} spellCheck={false}
        onChange={(event) => { onChange(event.target.value) }} onKeyDown={(event) => {
          if (event.key !== 'Escape' || query === '' || event.nativeEvent.isComposing) return
          event.preventDefault()
          onChange('')
        }} /></label>
    {children}
  </div>
}

/** One part of a list, as its button says it. */
export interface SettingsChip<Value extends string> {
  readonly value: Value
  readonly label: string
  readonly count?: number
  /** There is nothing of it. */
  readonly isDisabled?: boolean
}

/** The parts of a list. */
export interface SettingsChipsProps<Value extends string> {
  /** What they tell apart, for assistive technology. */
  readonly label?: string
  readonly chips: readonly SettingsChip<Value>[]
  readonly shown: Value
  readonly onPick: (value: Value) => void
}

/**
 * Draw the parts, one of which is shown.
 * @param props - the parts and what picking one does.
 * @returns the buttons.
 */
export function SettingsChips<Value extends string>({ label, chips, shown, onPick }: SettingsChipsProps<Value>) {
  return <div className={css.chips} role="radiogroup" aria-label={label}>
    {chips.map(chip => <button key={chip.value} type="button" role="radio" aria-checked={chip.value === shown} disabled={chip.isDisabled} title={chip.label}
      onClick={() => { onPick(chip.value) }}>{chip.label}{chip.count !== undefined && <small>{chip.count}</small>}</button>)}
  </div>
}

/** Stands where a list has nothing. */
export interface SettingsNothingProps {
  readonly title: string
  readonly icon: IconName
  readonly isSmall?: boolean
  /** What can be done about it. */
  readonly children?: ReactNode
}

/**
 * Say that there is nothing.
 * @param props - why, and what can be done.
 * @returns the words.
 */
export function SettingsNothing({ title, icon, isSmall = false, children }: SettingsNothingProps) {
  return <div className={css.nothing} data-small={isSmall ? '' : undefined}><Icon name={icon} size={28} /><b>{title}</b>{children}</div>
}
