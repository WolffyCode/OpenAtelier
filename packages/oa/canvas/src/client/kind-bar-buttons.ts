/** The grid and bars offer the same card kinds in the same order. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { CHAT_KIND } from '@openatelier/component-chat/contract'
import { BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import type { CanvasModel } from './canvas-model.ts'
import { derived } from './observable.ts'
import type { ErasedComponentType, TypeRegistry } from './registry.ts'
import { KindBarButton } from './ui/KindBarButton.tsx'

interface RegisteredButton {
  readonly type: ErasedComponentType
  readonly order: number
  readonly release: () => void
}

/**
 * Follow the effective grid registrations, including replacements and localized ordering.
 * @param ctx - the canvas plugin scope.
 * @param registry - the source of the grid.
 * @param model - opens the chosen kind in a new card.
 * @returns the disposer for all buttons and subscriptions.
 */
export function followKindBarButtons(ctx: Context, registry: TypeRegistry, model: CanvasModel): () => void {
  const registered = new Map<string, RegisteredButton>()
  const refresh = (): void => {
    const types = registry.gridItems()
    for (const [kind, button] of registered) {
      if (types[button.order] === button.type) continue
      button.release()
      registered.delete(kind)
    }
    for (const [order, type] of types.entries()) {
      if (registered.has(type.kind)) continue
      const id = 'kind:' + type.kind
      const open = (): void => {
        model.openNewCardOf(type.kind).catch((error: unknown) => { console.error('canvas: opening card failed', error) })
      }
      const kind = derived([ctx.locale], () => ({ label: type.label(), glyph: type.glyph, color: type.color }))
      const releaseInfo = ctx.barButtons.describe({
        id, group: 'cards', order, icon: type.glyph, color: type.color, press: open,
        ...type.kind === CHAT_KIND ? { command: 'session.new' as ShortcutCommandId } : {},
      })
      const releaseSlot = ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
        name: BAR_BUTTON_SLOT, id, label: type.label, order,
        inject: () => ({ open, hooks: { kind } }),
      }, KindBarButton))
      registered.set(type.kind, {
        type, order,
        release: () => {
          releaseSlot()
          releaseInfo()
        },
      })
    }
  }
  refresh()
  const releaseRegistry = registry.revision.subscribe(refresh)
  const releaseLanguage = ctx.locale.subscribe(refresh)
  return () => {
    releaseLanguage()
    releaseRegistry()
    for (const button of registered.values()) button.release()
    registered.clear()
  }
}
