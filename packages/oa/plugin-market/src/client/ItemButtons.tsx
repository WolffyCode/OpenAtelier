/** The settings' buttons and switch for one of many: a plugin, or a list plugins come from. */
import { useCallback, type ComponentProps } from 'react'
import { SettingsButton, SettingsSwitch, SettingsTextButton } from '@openatelier/settings/client/parts'

type ForItem<Props> = Omit<Props, 'onClick'> & {
  readonly id: string
  readonly run: (id: string) => void
}

/**
 * Draw a button.
 * @param props - which one, what is done with it, and the look.
 * @returns the button.
 */
export function ItemButton({ id, run, ...look }: ForItem<ComponentProps<typeof SettingsButton>>) {
  const press = useCallback((): void => { run(id) }, [id, run])
  return <SettingsButton {...look} onClick={press} />
}

/**
 * Draw a button that is only words.
 * @param props - which one, what is done with it, and the look.
 * @returns the button.
 */
export function ItemTextButton({ id, run, ...look }: ForItem<ComponentProps<typeof SettingsTextButton>>) {
  const press = useCallback((): void => { run(id) }, [id, run])
  return <SettingsTextButton {...look} onClick={press} />
}

/**
 * Draw the switch that turns a plugin on and off.
 * @param props - which one, what turns it, and the look.
 * @returns the switch.
 */
export function ItemSwitch({ id, turn, ...look }: Omit<ComponentProps<typeof SettingsSwitch>, 'onChange'> & {
  readonly id: string
  readonly turn: (id: string, isOn: boolean) => void
}) {
  const change = useCallback((isOn: boolean): void => { turn(id, isOn) }, [id, turn])
  return <SettingsSwitch {...look} onChange={change} />
}
