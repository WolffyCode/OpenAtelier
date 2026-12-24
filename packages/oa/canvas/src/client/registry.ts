/**
 * Registered component types. The canvas keeps one type-erased record per registration: state passes the kind's
 * schema before identity, accepts, title or availability ever see it (0310 §2.1). Per kind the `extension` priority
 * wins over `builtin`; a second registration on the same kind and priority throws.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostId } from '@openatelier/hosts/client/contract'
import { iconNamed, type IconName } from '@openatelier/ui-brand/client/icons'
import type { PaletteName } from '@openatelier/ui-brand/client/palette'
import type { PluginIcons } from '@openatelier/ui-brand/client/plugin-icons'
import type {
  Availability, CanvasComponentType, CanvasSceneMap, CanvasTabMenuItem, ComponentCreateContext, ComponentKind, ComponentRef,
  ComponentStateOf, LinkItem, SceneKind, Size, TabActivity, UnfinishedWork,
} from '../contract.ts'
import { OA_CANVAS_DUPLICATE_LINK_SCENE, OA_CANVAS_TYPE_ALREADY_EXISTS } from '../error-codes.ts'
import type { CardId, ComponentId } from '../types.ts'
import { ValueSource } from './observable.ts'

/** Where a component sits, without its state. */
export interface ComponentPlace {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly hostId: HostId | undefined
}

/** The result of checking a state against its kind's schema. */
export type ParsedState = { readonly ok: true; readonly state: unknown } | { readonly ok: false }

type MergeAnswer = { readonly merges: true; readonly state: unknown } | { readonly merges: false }

/** A scene a kind opens, with its look worked out. */
export interface ShownLinkItem extends Omit<LinkItem, 'look'> {
  readonly icon: IconName
  readonly color: PaletteName
}

/** A registered type as the canvas reads it: `string` kinds and `unknown` states. */
export interface ErasedComponentType {
  readonly implementation: string
  readonly kind: string
  readonly priority: 'extension' | 'builtin'
  readonly label: () => string
  /** The plugin it belongs to. */
  readonly plugin: string
  /** As the plugin's icon is now. */
  readonly glyph: IconName
  readonly color: PaletteName
  /** Where a grid lists the kind; the default when the type gives none. */
  readonly order: number
  readonly newCardCommand?: ShortcutCommandId
  /** Whether the kind says how to start a new one (a grid tab turning, 复制页签). */
  readonly hasStart: boolean
  /** Whether a grid offers the kind: it says how to start one, and does not opt out. */
  readonly isInGrid: boolean
  readonly defaultSize: Size
  readonly minSize: Size | undefined
  readonly host: 'per-host' | 'client'
  /** Whether its body says itself that the host is out of reach. */
  readonly saysOffline: boolean
  readonly multiple: boolean
  /** Check a state against the kind's schema. */
  parse(state: unknown): ParsedState
  /** The identity of a checked state; undefined when the kind has none. */
  identityOf(state: unknown): string | undefined
  /** Ask the kind whether two tabs of one content should become one. */
  mergeOf(present: unknown, incoming: unknown): MergeAnswer
  /** Whether the kind accepts this scene at all. */
  acceptsScene(scene: SceneKind): boolean
  /** The scenes the kind's tabs open through their links, with how they open each out of the box; in panel order. */
  readonly opens: readonly ShownLinkItem[]
  /** The state for a scene target; undefined when the kind does not accept it. */
  accept<S extends SceneKind>(scene: S, target: CanvasSceneMap[S], host: HostId | undefined): unknown
  /** The state a grid tab turns into, or a promise of it; undefined (or resolving to it) leaves the grid. */
  start(context: ComponentCreateContext): unknown
  /** The live title of a component; undefined when the kind has none or the state does not parse. */
  title(place: ComponentPlace, state: unknown): HostObservable<string> | undefined
  /** The path of the file whose type's icon stands for a tab; undefined when the kind's drawing does. */
  iconFileOf(state: unknown): string | undefined
  /** The availability of a component; undefined when the kind does not report one or the state does not parse. */
  availability(place: ComponentPlace, state: unknown): HostObservable<Availability> | undefined
  /** What a component is doing; undefined when the kind does not report it or the state does not parse. */
  status(place: ComponentPlace, state: unknown): HostObservable<TabActivity | undefined> | undefined
  /** What a component has not finished; undefined when the kind does not report it or the state does not parse. */
  unfinished(place: ComponentPlace, state: unknown): HostObservable<UnfinishedWork | undefined> | undefined
  /** The kind's own items on a tab's menu, or a promise of them; none when the kind adds none or the state does not parse. */
  tabMenu(place: ComponentPlace, state: unknown): readonly CanvasTabMenuItem[] | Promise<readonly CanvasTabMenuItem[]>
  /** What letting files go on a component's card does; undefined when the kind does not take files or the state does not parse. */
  filesDropLabel(place: ComponentPlace, state: unknown): string | undefined
}

const DEFAULT_PRIORITY = 'builtin'
const NO_OPENINGS: readonly ShownLinkItem[] = []
const NO_TAB_MENU: readonly CanvasTabMenuItem[] = []
/** Where a kind sits in a grid when its type says nothing (卡片实现规格 3.1). */
const DEFAULT_GRID_ORDER = 1000

/** The item keeps its identity while the icon of the plugin it looks like comes, goes or changes. */
function shownLink({ look, ...item }: LinkItem, icons: PluginIcons): ShownLinkItem {
  if (!('plugin' in look)) return { ...item, ...look }
  const { plugin } = look
  return {
    ...item,
    get icon() { return icons.of(plugin).glyph },
    get color() { return icons.of(plugin).color },
  }
}

function erase<K extends ComponentKind>(type: CanvasComponentType<K>, icons: PluginIcons): ErasedComponentType {
  const parse = (state: unknown): ReturnType<typeof type.state.safeParse> => type.state.safeParse(state)
  const refOf = (place: ComponentPlace, state: unknown): ComponentRef<K> | undefined => {
    const parsed = parse(state)
    if (!parsed.success) return undefined
    // `ComponentStateOf<K>` is `CanvasComponentStateMap[K]` for every merged kind, which TypeScript cannot resolve for
    // a generic `K`; this is the one place the canvas narrows a checked state to the kind's view of it.
    const checked = parsed.data as ComponentStateOf<K>
    return { ...place, state: checked }
  }
  return {
    implementation: type.implementation,
    kind: type.kind,
    priority: type.priority ?? DEFAULT_PRIORITY,
    label: type.label,
    plugin: type.plugin,
    get glyph() { return type.glyph === undefined ? icons.of(type.plugin).glyph : iconNamed(type.glyph) },
    get color() { return icons.of(type.plugin).color },
    order: type.order ?? DEFAULT_GRID_ORDER,
    ...type.newCardCommand ? { newCardCommand: type.newCardCommand } : {},
    hasStart: type.start !== undefined,
    isInGrid: type.start !== undefined && type.inGrid !== false,
    defaultSize: type.defaultSize,
    minSize: type.minSize,
    host: type.host,
    saysOffline: type.saysOffline === true,
    multiple: type.multiple,
    parse: (state) => {
      const parsed = parse(state)
      return parsed.success ? { ok: true, state: parsed.data } : { ok: false }
    },
    identityOf: (state) => {
      const parsed = parse(state)
      if (!parsed.success) return undefined
      if (!type.multiple) return type.kind
      return type.identity?.(parsed.data)
    },
    mergeOf: (present, incoming) => {
      if (!type.mergeSame || !type.identity) return { merges: false }
      try {
        const current = parse(present)
        const next = parse(incoming)
        if (!current.success || !next.success) return { merges: false }
        // A single-instance kind's lookup key is its kind, regardless of its explicit content identity.
        if (!type.multiple && type.identity(current.data) !== type.identity(next.data)) return { merges: false }
        const merged = type.mergeSame(current.data, next.data)
        if (merged === undefined) return { merges: false }
        const checked = parse(merged)
        if (checked.success) return { merges: true, state: checked.data }
        console.error('Invalid mergeSame result, keeping both tabs', type.kind, checked.error)
      } catch (error) {
        console.error('mergeSame failed, keeping both tabs', type.kind, error)
      }
      return { merges: false }
    },
    acceptsScene: scene => typeof type.accepts?.[scene] === 'function',
    opens: type.opens?.map(item => shownLink(item, icons)) ?? NO_OPENINGS,
    accept: (scene, target, host) => type.accepts?.[scene]?.(target, host),
    start: context => type.start?.(context),
    title: (place, state) => {
      const ref = refOf(place, state)
      return ref === undefined ? undefined : type.title?.(ref)
    },
    iconFileOf: (state) => {
      const parsed = parse(state)
      return parsed.success ? type.iconFile?.(parsed.data) : undefined
    },
    availability: (place, state) => {
      const ref = refOf(place, state)
      return ref === undefined ? undefined : type.availability?.(ref)
    },
    status: (place, state) => {
      const ref = refOf(place, state)
      return ref === undefined ? undefined : type.status?.(ref)
    },
    unfinished: (place, state) => {
      const ref = refOf(place, state)
      return ref === undefined ? undefined : type.unfinished?.(ref)
    },
    tabMenu: (place, state) => {
      const ref = refOf(place, state)
      if (ref === undefined) return NO_TAB_MENU
      return type.tabMenu?.(ref) ?? NO_TAB_MENU
    },
    filesDropLabel: (place, state) => {
      const ref = refOf(place, state)
      return ref === undefined ? undefined : type.filesDropLabel?.(ref)
    },
  }
}

/** The registered types and which one is in force per kind. */
export class TypeRegistry {
  private readonly registrations: ErasedComponentType[] = []
  /** Bumps on every registration change and every change of a plugin's icon, so derived views know to recompute. */
  readonly revision = new ValueSource(0)

  /** @param icons - the icons of the plugins the types belong to; followed for as long as both are there. */
  constructor(private readonly icons: PluginIcons) {
    icons.revision.subscribe(() => { this.bump() })
  }

  /**
   * Register a type.
   * @param type - the component type.
   * @returns the disposer.
   * @throws {HarnessError} `OA_CANVAS_DUPLICATE_LINK_SCENE` for two items opening the same scene.
   * @throws {HarnessError} `OA_CANVAS_TYPE_ALREADY_EXISTS` when the same kind already has a registration of the same priority.
   */
  register<K extends ComponentKind>(type: CanvasComponentType<K>): () => void {
    const erased = erase(type, this.icons)
    const clash = this.registrations.find(other => other.kind === erased.kind && other.priority === erased.priority)
    if (clash !== undefined) {
      throw new HarnessError(
        `canvas: kind "${erased.kind}" already has a ${erased.priority} type (${clash.implementation})`, OA_CANVAS_TYPE_ALREADY_EXISTS,
      )
    }
    const scenes = new Set<string>()
    for (const item of erased.opens) {
      const scene: string = item.scene
      if (scenes.has(scene)) {
        throw new HarnessError(
          `canvas: kind "${erased.kind}" opens scene "${scene}" twice`, OA_CANVAS_DUPLICATE_LINK_SCENE,
        )
      }
      scenes.add(scene)
    }
    this.registrations.push(erased)
    this.bump()
    return () => {
      const index = this.registrations.indexOf(erased)
      if (index < 0) return
      this.registrations.splice(index, 1)
      this.bump()
    }
  }

  /**
   * The type in force for a kind: an extension over the built-in one.
   * @param kind - the component kind.
   * @returns the type, or undefined when none is registered.
   */
  effective(kind: string): ErasedComponentType | undefined {
    const forKind = this.registrations.filter(type => type.kind === kind)
    return forKind.find(type => type.priority === 'extension') ?? forKind[0]
  }

  /**
   * The types in force, each kind once, extensions first and then in registration order.
   * @returns the types.
   */
  inForce(): ErasedComponentType[] {
    const kinds = [...new Set(this.registrations.map(type => type.kind))]
    const types = kinds.map(kind => this.effective(kind)).filter(type => type !== undefined)
    return types.toSorted((left, right) => rankOf(left) - rankOf(right))
  }

  /**
   * The kinds a grid tab offers, by `order`, equal ones by name (卡片实现规格 3.2).
   * @returns the types.
   */
  gridItems(): ErasedComponentType[] {
    return this.inForce()
      .filter(type => type.isInGrid)
      .toSorted((left, right) => left.order - right.order || left.label().localeCompare(right.label(), 'zh'))
  }

  private bump(): void {
    this.revision.set(this.revision.getSnapshot() + 1)
  }
}

function rankOf(type: ErasedComponentType): number {
  return type.priority === 'extension' ? 0 : 1
}
