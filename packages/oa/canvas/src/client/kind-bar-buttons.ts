/** The grid and bars offer the same card kinds in the same order. @module */
import type { Context } from '@deepseek-ai/cordis'
import { BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import { COMPONENT_BODY_SLOT } from '../contract.ts'
import type { CanvasModel } from './canvas-model.ts'
import { derived } from './observable.ts'
import type { ErasedComponentType, TypeRegistry } from './registry.ts'
import { KindBarButton } from './ui/KindBarButton.tsx'

interface RegisteredButton {
  readonly type: ErasedComponentType
  /** The drawing and color it was registered with. */
  readonly look: string
  readonly order: number
  readonly release: () => void
}

function lookOf({ glyph, color }: ErasedComponentType): string {
  return `${glyph} ${color}`
}

/**
 * Keep something for as long as one package draws an implementation's body, and make it anew when another one does. The
 * plugin of a kind registers the kind and its body, and the slot knows which package the body is from.
 * @param ctx - the canvas plugin scope.
 * @param implementation - the implementation, as its body is registered.
 * @param make - makes it for the package, undefined while the body is not registered or its package cannot be told.
 * @returns the disposer of both.
 */
function followPackage(ctx: Context, implementation: string, make: (owner: string | undefined) => () => void): () => void {
  const ownerOf = () => ctx.slots.entriesOfSlot(COMPONENT_BODY_SLOT).find(entry => entry.options.key === implementation)?.module
  let owner = ownerOf()
  let release = make(owner)
  const stop = ctx.slots.subscribe(COMPONENT_BODY_SLOT, () => {
    const next = ownerOf()
    if (next === owner) return
    owner = next
    release()
    release = make(owner)
  })
  return () => {
    stop()
    release()
  }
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
      if (types[button.order] === button.type && button.look === lookOf(button.type)) continue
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
      const releaseInfo = followPackage(ctx, type.implementation, owner => ctx.barButtons.describe({
        id, icon: type.glyph, color: type.color, press: open, cardKind: { package: owner, order },
        ...type.newCardCommand ? { command: type.newCardCommand } : {},
      }))
      const releaseSlot = ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
        name: BAR_BUTTON_SLOT, id, label: type.label, order, locale: 'oaCanvas',
        inject: () => ({ open, hooks: { kind } }),
      }, KindBarButton))
      registered.set(type.kind, {
        type, order, look: lookOf(type),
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
