/**
 * Isolated sample: with no kind merged in (`ComponentKind` is `never`), an implementation using `string` kinds and
 * `unknown` state still implements `CanvasService` and the body hook factory.
 */
import { useSyncExternalStore } from 'react'
import type { HostObservable, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CanvasComponentInfo, CanvasComponentType, CanvasService, CardOpenResult, ComponentKind, ComponentStateOf,
  CreateCardOptions, NewComponent, OpenResult, RevealOptions, SceneRequest, UseCanvasComponentInfo,
} from '@openatelier/canvas/client/contract'
import type { CardId, ComponentId } from '@openatelier/canvas/types'

/** The type-erased registry entry: state passes the schema before identity or accepts run. */
interface ErasedType {
  readonly implementation: string
  readonly kind: string
  readonly parse: (state: unknown) => { readonly ok: true; readonly identity: string | undefined } | { readonly ok: false }
}

function erase<K extends ComponentKind>(type: CanvasComponentType<K>): ErasedType {
  return {
    implementation: type.implementation,
    kind: type.kind,
    parse: (state) => {
      const parsed = type.state.safeParse(state)
      if (!parsed.success) return { ok: false }
      return { ok: true, identity: type.identity?.(parsed.data) }
    },
  }
}

/** A new component after type erasure, as the implementation reads it. */
type ErasedNewComponent = { readonly kind: string } & (
  | { readonly mode: 'state'; readonly state: unknown }
  | { readonly mode: 'init'; readonly init: (signal: AbortSignal) => Promise<unknown> }
  | { readonly mode: 'create' }
)

function eraseNew(component: NewComponent): ErasedNewComponent {
  return component
}

export class SampleCanvas implements Pick<CanvasService, 'registerType' | 'createCard' | 'addComponent' | 'reveal' | 'open'> {
  private readonly types = new Map<string, ErasedType>()

  registerType<K extends ComponentKind>(type: CanvasComponentType<K>): () => void {
    this.types.set(type.kind, erase(type))
    return () => { this.types.delete(type.kind) }
  }

  async createCard(options: CreateCardOptions): Promise<CardOpenResult> {
    const first = options.first === undefined ? undefined : eraseNew(options.first)
    if (first === undefined) return { status: 'empty-card', cardId: 'c1' as CardId }
    switch (first.mode) {
      case 'state': return this.commit(first.kind, first.state)
      case 'init': {
        const state = await first.init(new AbortController().signal)
        return state === undefined ? { status: 'cancelled' } : this.commit(first.kind, state)
      }
      case 'create': return { status: 'cancelled' }
    }
  }

  async addComponent(_cardId: CardId, component: NewComponent, _options: { readonly userInitiated: boolean }): Promise<OpenResult> {
    const erased = eraseNew(component)
    return erased.mode === 'state' ? this.commit(erased.kind, erased.state) : { status: 'cancelled' }
  }

  async reveal(_target: CardId | ComponentId, _options: RevealOptions): Promise<CardOpenResult> {
    return { status: 'rejected', reason: 'invalid-target' }
  }

  async open(request: SceneRequest): Promise<OpenResult> {
    return request.scene === 'openatelier.core/conversation' ? { status: 'rejected', reason: 'no-acceptor' } : { status: 'rejected', reason: 'unsupported' }
  }

  private commit(kind: string, state: unknown): OpenResult {
    const type = this.types.get(kind)
    if (type === undefined || !type.parse(state).ok) return { status: 'rejected', reason: 'invalid-target' }
    return { status: 'opened', cardId: 'c1' as CardId, componentId: 'k1' as ComponentId }
  }
}

/** Hook factory of `canvas.component.body`: turns the occurrence context into `useComponentInfo`. */
export const componentInfoFactory: SlotHookFactory<'canvas.component.body', UseCanvasComponentInfo> = (_standard, source) =>
  function useComponentInfo<K extends string = string>(): CanvasComponentInfo<K> {
    // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
    const info = useSyncExternalStore(source.subscribe, source.getSnapshot)
    // The canvas dispatches by the recorded kind, so a body only ever sees the kind it registered.
    return info as CanvasComponentInfo<K>
  }

/** Information the canvas builds uses `string` kinds and `unknown` state. */
export function erasedState(info: CanvasComponentInfo): ComponentStateOf<string> {
  return info.component.state
}

export type InfoSource = HostObservable<CanvasComponentInfo>
