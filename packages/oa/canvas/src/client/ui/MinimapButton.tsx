/** The bar and the command share a single window's minimap preference. @module */
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_ICON_BUTTON_ATTRIBUTE, towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'

export const MINIMAP_ICON: IconName = 'minimap'

type MinimapProps = BarButtonProps & PropsLocale<'oaCanvas'> & InjectFace<{
  readonly toggle: () => void
  readonly hooks: { readonly isPinned: HostObservable<boolean> }
}>

/**
 * @param props - the pinned preference, independent of transient movement.
 * @returns the minimap switch.
 */
export function MinimapButton({ edge, t, toggle, useIsPinned }: MinimapProps) {
  const pinned = useIsPinned(value => value)
  const label = t('bar.minimap')
  return <Tooltip label={label} side={towardCanvas(edge)}>
    <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={label} aria-pressed={pinned} onClick={toggle}>
      <Icon name={MINIMAP_ICON} />
    </button>
  </Tooltip>
}
