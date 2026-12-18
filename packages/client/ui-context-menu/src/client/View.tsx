/** Shared Web renderer for Client menu contributions. */
import { useCallback } from 'react'
import { Menu, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsStore, PropsRenderSlots, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Shortcuts, ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { createMenuStore } from './store.ts'
import type { MenuActionView } from './types.ts'
import { isContextMenuTrigger } from './external-trigger.ts'

/**
 * @param actions - plain presentation.
 * @param catalog - effective user shortcuts.
 * @param renderSlot - owner-authorized keyed icon renderer.
 * @returns Existing Menu entries.
 */
export function menuEntries(
  actions: readonly MenuActionView[], catalog: readonly ShortcutCatalogEntry[],
  renderSlot: PropsRenderSlots<'contextMenu.icon'>['renderSlot'],
): MenuEntry[] {
  return actions.flatMap((action) => {
    const separator: MenuEntry[] = action.separatorBefore ? [{ type: 'separator', id: `${action.id}:separator` }] : []
    if (action.hint === true) return [...separator, { type: 'hint', id: action.id, text: action.label }]
    const shortcut = catalog.find(entry => entry.id === action.commandId)
    const item: MenuEntry = { id: action.id, label: action.label,
      ...(shortcut === undefined ? {} : { shortcut }),
      ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
      ...(action.disabledReason === undefined ? {} : { disabledReason: action.disabledReason }),
      ...(action.note === undefined ? {} : { note: action.note }),
      ...(action.noteStyle === undefined ? {} : { noteStyle: action.noteStyle }),
      ...(action.danger === undefined ? {} : { danger: action.danger }),
      ...(action.checked === undefined ? {} : { checked: action.checked }),
      ...(action.icon === undefined ? {} : {
        icon: renderSlot('contextMenu.icon', { icon: action.icon }, { entryKey: action.icon.key }),
      }),
      ...(action.children === undefined ? {} : { submenu: withoutLeadingLine(menuEntries(action.children, catalog, renderSlot)) }),
    }
    return [...separator, ...headingEntries(action, renderSlot), item]
  })
}

/**
 * A list that opens a menu or a submenu, without a line at its very top: a line parts two groups, so the group a
 * contribution leads off with (卡片公共 alone on a card's header) draws none. The footer keeps its own, which parts it
 * from the content above.
 * @param entries - the entries from the top.
 * @returns them without a leading separator.
 */
function withoutLeadingLine(entries: MenuEntry[]): MenuEntry[] {
  const [first] = entries
  const isLeadingLine = first !== undefined && 'type' in first && first.type === 'separator'
  return isLeadingLine ? entries.slice(1) : entries
}

/**
 * The heading an action starts its group with: its name, the glyph before it and what the group is for.
 * @param action - the action.
 * @param renderSlot - owner-authorized keyed icon renderer.
 * @returns the heading entry, or none.
 */
function headingEntries(action: MenuActionView, renderSlot: PropsRenderSlots<'contextMenu.icon'>['renderSlot']): MenuEntry[] {
  const heading = action.headingBefore
  if (heading === undefined) return []
  const icon = heading.icon
  return [{
    type: 'label', id: `${action.id}:heading`, text: heading.label,
    ...(heading.detail === undefined ? {} : { detail: heading.detail }),
    ...(icon === undefined ? {} : { icon: renderSlot('contextMenu.icon', { icon }, { entryKey: icon.key }) }),
  }]
}

/** Shared overlay callbacks. */
export interface MenuOverlayInjected {
  hooks: { catalog: Shortcuts['catalog'] }
  close: () => void
  returnFocus?: () => HTMLElement | null
  select: (id: string) => void
}
type Props = PropsStore<ReturnType<typeof createMenuStore>>
  & PropsRenderSlots<'contextMenu.content' | 'contextMenu.icon'> & InjectFace<MenuOverlayInjected> & PropsLocale<'contextMenu'>

/** @param props - registered state, target-specific legacy rows, and actions. @returns one menu and persistent feedback. */
export function MenuOverlay({ useStore, actions, renderSlot, close, select, returnFocus, useCatalog, t }: Props) {
  const catalog = useCatalog(value => value)
  const { target, point, minWidth, items, notice, occurrence, closing, replacing } = useStore(s => s)
  const dismissNotice = useCallback(() => { actions.notify(null) }, [actions])
  return <>
    <Menu key={occurrence} open={target !== null} anchor={null} portal autoFocus contextual returnFocus={returnFocus}
      submenuBackLabel={t('back')} isExternalTrigger={isContextMenuTrigger}
      exiting={closing ? replacing ? 'replace' : 'dismiss' : undefined}
      anchorPoint={point} align={point.align ?? 'start'} minWidth={minWidth}
      items={withoutLeadingLine(menuEntries(items.filter(item => !item.afterContent), catalog, renderSlot))}
      footer={menuEntries(items.filter(item => item.afterContent), catalog, renderSlot)} onClose={close} onSelect={select}>
      {target !== null && renderSlot('contextMenu.content', { target, dismiss: close }, { entryKey: target.kind })}
    </Menu>
    {notice !== null && <Toast key={notice.id} text={notice.text}
      {...notice.action === undefined ? {} : { actions: [notice.action] }}
      {...notice.success ? { tone: 'success' as const } : {}} onDone={dismissNotice} />}
  </>
}
