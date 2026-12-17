/**
 * A component kind's glyph in its kind's color, the same in a tab, on 「⌄ n」 and in menus (卡片实现规格 4.2); the
 * warning in its place for a kind whose plugin is gone (3.4). Also the canvas's other menu icons: a kind's glyph in the
 * heading's own color (9.2 「页签特有」).
 * @module
 */
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { ErasedComponentType, TypeRegistry } from '../registry.ts'
import css from './Canvas.module.css'

/** The menu icon key the canvas draws a kind's glyph under; the icon's `value` names the kind. */
export const KIND_MENU_ICON = 'openatelier.canvas.kind'
/** The menu icon key for a kind's glyph in the color of the heading it stands before; `value` names the kind. */
export const KIND_HEADING_ICON = 'openatelier.canvas.kind-heading'

/** A glyph drawn 16 square, as tabs and menu rows draw their icons (卡片实现规格 4.2, 9.1). */
const GLYPH_SIZE = 16

/**
 * @param props - the kind, none for one whose plugin is gone.
 * @returns the glyph.
 */
export function KindGlyph({ type }: { readonly type: ErasedComponentType | undefined }) {
  if (type === undefined) return <span className={css.icon}><Icon name='status/warning' size={GLYPH_SIZE} /></span>
  return <span className={css.icon} style={{ color: paletteVar(type.color) }}><Icon name={type.glyph} size={GLYPH_SIZE} /></span>
}

/** What the canvas gives its menu icon: the kinds registered. */
export type KindMenuIconInjected = { readonly registry: TypeRegistry }

/**
 * A menu row's kind glyph, such as a tab's in 「⌄ n」's list.
 * @param props - the captured icon, whose value is the kind, and the registry.
 * @returns the glyph.
 */
export function KindMenuIcon({ icon, registry }: Pick<PropsRuntime<'contextMenu.icon'>, 'icon'> & InjectFace<KindMenuIconInjected>) {
  return <KindGlyph type={icon.value === undefined ? undefined : registry.effective(icon.value)} />
}

/**
 * A heading's glyph for a tab's kind (卡片实现规格 9.2 「页签特有」): its drawing in the heading's own faint color.
 * @param props - the captured icon, whose value is the kind, and the registry.
 * @returns the glyph.
 */
export function KindHeadingIcon({ icon, registry }: Pick<PropsRuntime<'contextMenu.icon'>, 'icon'> & InjectFace<KindMenuIconInjected>) {
  const type = icon.value === undefined ? undefined : registry.effective(icon.value)
  return <Icon name={type?.glyph ?? 'status/warning'} size={GLYPH_SIZE} />
}
