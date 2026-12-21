/** One grid entry on a bar. @module */
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_ICON_BUTTON_ATTRIBUTE, towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { paletteVar, type PaletteName } from '@openatelier/ui-brand/client/palette'

type KindProps = BarButtonProps & PropsLocale<'oaCanvas'> & InjectFace<{
  readonly open: () => void
  readonly hooks: { readonly kind: HostObservable<{ label: string; glyph: IconName; color: PaletteName }> }
}>

/**
 * @param props - the current grid entry and its open command.
 * @returns the entry with its original palette color on every edge.
 */
export function KindBarButton({ edge, t, open, useKind }: KindProps) {
  const kind = useKind(value => value)
  const label = t('bar.addCard', { name: kind.label })
  return <Tooltip label={label} side={towardCanvas(edge)}>
    <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={label}
      style={{ color: paletteVar(kind.color) }} onClick={open}>
      <Icon name={kind.glyph} size={16} />
    </button>
  </Tooltip>
}
