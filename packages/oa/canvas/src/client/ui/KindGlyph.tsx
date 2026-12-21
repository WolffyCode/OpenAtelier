/**
 * What stands for a tab, the same in the strip, on 「⌄ n」 and in menus (卡片实现规格 4.2): its kind's glyph in the kind's
 * color, or the icon of its file's type; the warning in its place for a kind whose plugin is gone (3.4). Also
 * the canvas's other menu icons: a kind's glyph in the heading's own color (9.2 「页签特有」).
 * @module
 */
import type { ReactNode } from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { ErasedComponentType, TypeRegistry } from '../registry.ts'
import { TAB_ICON_SIZE } from './tab-strip.ts'
import css from './Canvas.module.css'

/** The menu icon key for a kind's glyph in the color of the heading it stands before; `value` names the kind. */
export const KIND_HEADING_ICON = 'openatelier.canvas.kind-heading'

/** The menu icon key for the icon of a file's type, on the row of a tab that shows the file; `value` is its path. */
export const TAB_FILE_ICON = 'openatelier.canvas.tab-file'

/** What stands for a tab. */
export interface TabIcon {
  /** Its kind; undefined for one whose plugin is gone. */
  readonly type: ErasedComponentType | undefined
  /** The path of the file it shows, for a kind whose tabs are files. */
  readonly file?: string | undefined
}

/**
 * The drawing alone, for a place with a color and a mark of its own.
 * @param props - what stands for the tab, and the size.
 * @returns the drawing.
 */
export function TabDrawing({ type, file, size }: TabIcon & { readonly size: number }) {
  if (type !== undefined && file !== undefined) return <FileTypeIcon path={file} size={size} />
  return <Icon name={type?.glyph ?? 'status/warning'} size={size} />
}

/**
 * @param props - what stands for the tab; its size: a tab's 16 unless the place says less; and the mark at its corner,
 *   if any.
 * @returns the glyph.
 */
export function KindGlyph({ type, file, size = TAB_ICON_SIZE.kind, mark }: TabIcon & {
  readonly size?: number
  readonly mark?: ReactNode
}) {
  const color = type === undefined ? {} : { style: { color: paletteVar(type.color) } }
  return <span className={css.icon} {...color}><TabDrawing type={type} file={file} size={size} />{mark}</span>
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
 * The icon of a tab's file on its menu row.
 * @param props - the captured icon, whose value is the file's path.
 * @returns the icon.
 */
export function TabFileIcon({ icon }: Pick<PropsRuntime<'contextMenu.icon'>, 'icon'>) {
  return <FileTypeIcon path={icon.value ?? ''} size={TAB_ICON_SIZE.kind} />
}

/**
 * A heading's glyph for a tab's kind (卡片实现规格 9.2 「页签特有」): its drawing in the heading's own faint color.
 * @param props - the captured icon, whose value is the kind, and the registry.
 * @returns the glyph.
 */
export function KindHeadingIcon({ icon, registry }: Pick<PropsRuntime<'contextMenu.icon'>, 'icon'> & InjectFace<KindMenuIconInjected>) {
  const type = icon.value === undefined ? undefined : registry.effective(icon.value)
  return <Icon name={type?.glyph ?? 'status/warning'} size={TAB_ICON_SIZE.kind} />
}
