/** The settings button on the bars. */
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_ICON_BUTTON_ATTRIBUTE, towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'

/** The command that opens and closes the panel; the gear and the way back to the canvas show its effective keys. */
export const SETTINGS_OPEN_COMMAND = 'settings.open' as ShortcutCommandId
/** What an absent or unbound command shows: no keys. Shared so the selector result stays stable. */
const NO_KEYS: readonly string[] = []

/** The gear's icon, on its bar and where the shell lists it (its 「⋯」 menu, 「栏里放什么…」). */
export const GEAR_ICON: IconName = 'general/settings'

/**
 * The keys that open and close the settings now.
 * @param entries - the shortcut catalog.
 * @returns the keycaps; none while the command has no key.
 */
export function openKeys(entries: readonly ShortcutCatalogEntry[]): readonly string[] {
  return entries.find(entry => entry.id === SETTINGS_OPEN_COMMAND)?.keys ?? NO_KEYS
}

/** What the gear injects: the open action and the shortcut catalog its tooltip reads the keys from. */
export type GearInjected = {
  readonly open: () => void
  readonly hooks: { readonly shortcutCatalog: HostObservable<readonly ShortcutCatalogEntry[]> }
}

/** Render the settings button on its bar (S11 1.1).
 * @param props - The bar's edge, the settings action, the shortcut catalog and localized labels.
 * @returns Settings button with its name and keys in a tooltip.
 */
export function Gear({ edge, open, useShortcutCatalog, t }: BarButtonProps & PropsLocale<'oaSettings'> & InjectFace<GearInjected>) {
  const keys = useShortcutCatalog(openKeys)
  return <Tooltip label={t('title')} shortcutKeys={keys} side={towardCanvas(edge)}>
    <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={t('title')} onClick={() => { open() }}><Icon name={GEAR_ICON} /></button>
  </Tooltip>
}
