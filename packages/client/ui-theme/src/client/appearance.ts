/**
 * What components take from the public appearance settings and what they set for themselves. A value has two sources
 * only: the component's own, or else the public one. Only what a component set is stored, so a public change reaches
 * every component that follows at once. The interface theme, font and size are not among the items.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { CodeLook } from '@deepseek-ai/dsh-util-code-language'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  FONT_SIZE_SPECS, fontFamilyVariable, isCodeTheme, isFontSize, normalizeFontFamily,
  type AppearanceOverrides, type InheritedItem, type InheritedValues,
} from '../theme-settings.ts'
import {
  APPEARANCE_COMPONENT_EXISTS, APPEARANCE_COMPONENT_UNKNOWN, APPEARANCE_ITEM_UNKNOWN, APPEARANCE_VALUE_INVALID,
} from './error-codes.ts'
import type { ThemeSnapshot } from './index.ts'

/** A component that draws text or code by the appearance settings. */
export interface AppearanceComponent {
  /** Unique; a user's plugin takes the name of its package, under which its values are dropped when it is uninstalled. */
  readonly id: string
  /** Its name in the interface language, read again when the language changes. */
  readonly label: () => string
  /** The settings page with its rows; left out, it only follows the public settings. */
  readonly settingsPage?: string
  /** What it draws by. Reading or setting anything else throws. */
  readonly items: readonly InheritedItem[]
}

/** One item of a component. */
export interface InheritedReading<Item extends InheritedItem = InheritedItem> {
  /** What the component draws by. */
  readonly value: InheritedValues[Item]
  /** Whether the component set it itself; it may equal the public value. */
  readonly isOwn: boolean
  /** What the public settings say. */
  readonly publicValue: InheritedValues[Item]
}

/** How a component is drawn, for the element around it. */
export interface ComponentLook {
  /** CSS variables of what the component set itself; everything else comes from the page. */
  readonly variables: Readonly<Record<string, string>>
  /** How its code is drawn. */
  readonly code: CodeLook
  /** What it draws by; an item it did not name has the public value. */
  readonly values: Readonly<InheritedValues>
}

/** A component that set an item itself. */
export interface AppearanceDeviation {
  readonly id: string
  readonly label: string
  readonly settingsPage: string | undefined
  /** What it set. */
  readonly value: InheritedValues[InheritedItem]
}

/** What {@link AppearanceRuntime} needs of the theme service. */
export interface AppearanceStore {
  getTheme(): ThemeSnapshot
  writeOverrides(change: OverrideChange): Promise<boolean>
  dropOverrides(id: string): Promise<boolean>
}

/** One item of one component set, or dropped when `value` is undefined. */
export interface OverrideChange {
  readonly id: string
  readonly item: InheritedItem
  readonly value: InheritedValues[InheritedItem] | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What components take from the public appearance settings. */
    appearance: AppearanceRuntime
  }
}

/**
 * The public value of every item.
 * @param theme - the current theme snapshot.
 * @returns the values.
 */
export function publicValues(theme: ThemeSnapshot): InheritedValues {
  const { fontSizes, fontFamilies, codeLook } = theme
  return {
    textFontSize: fontSizes.text, codeTheme: codeLook.theme, codeFontFamily: fontFamilies.code, codeFontSize: fontSizes.code,
    codeLineNumbers: codeLook.lineNumbers, codeWrap: codeLook.wrap,
  }
}

const IS_VALID: { readonly [Item in InheritedItem]: (value: unknown) => boolean } = {
  textFontSize: value => typeof value === 'number' && isFontSize('text', value),
  codeTheme: isCodeTheme,
  codeFontFamily: value => typeof value === 'string',
  codeFontSize: value => typeof value === 'number' && isFontSize('code', value),
  codeLineNumbers: value => typeof value === 'boolean',
  codeWrap: value => typeof value === 'boolean',
}

/** The variables that put a component's own values over the page's. */
function variablesOf({ textFontSize, codeFontFamily, codeFontSize }: Partial<InheritedValues>): Record<string, string> {
  const variables: Record<string, string> = {}
  if (textFontSize !== undefined) variables[FONT_SIZE_SPECS.text.variable] = `${String(textFontSize)}px`
  if (codeFontSize !== undefined) variables[FONT_SIZE_SPECS.code.variable] = `${String(codeFontSize)}px`
  // The built-in font has to be named: the page may have another one.
  if (codeFontFamily !== undefined) variables[fontFamilyVariable('code')] = codeFontFamily || `var(${fontFamilyVariable('code')}-default)`
  return variables
}

/** `ctx.appearance`: the components that follow the public settings, and what each set for itself. */
export class AppearanceRuntime {
  private readonly components = new Map<string, AppearanceComponent>()
  private readonly looks = new WeakMap<AppearanceComponent, { readonly theme: ThemeSnapshot; readonly look: ComponentLook }>()
  private readonly listeners = new Set<() => void>()
  private changes = 0

  /** Counts every change of any component, of the public settings and of which components there are. */
  readonly revision: HostObservable<number> = {
    getSnapshot: () => this.changes,
    subscribe: (listener) => {
      // A function of its own, so that one listener may subscribe twice.
      const hear = (): void => { listener() }
      this.listeners.add(hear)
      return () => { this.listeners.delete(hear) }
    },
  }

  /**
   * @param ctx - the theme plugin's context.
   * @param store - the theme service, which holds and writes the settings.
   */
  constructor(ctx: Context, private readonly store: AppearanceStore) {
    ctx.on('theme/change', () => { this.announce() })
  }

  /**
   * Say that a component draws by the appearance settings.
   * @param component - which one, where its settings are and what it draws by. An id that is there already throws.
   * @returns take it away again; what it set for itself stays stored for the next time.
   */
  register(component: AppearanceComponent): () => void {
    if (this.components.has(component.id)) {
      throw new HarnessError(`appearance component "${component.id}" is registered already`, APPEARANCE_COMPONENT_EXISTS)
    }
    this.components.set(component.id, component)
    this.announce()
    return () => {
      if (this.components.get(component.id) !== component) return
      this.components.delete(component.id)
      this.announce()
    }
  }

  /**
   * Read what a component draws by.
   * @param id - a registered component; another one throws.
   * @param item - one of its items; another one throws.
   * @returns the value, whether it is the component's own, and the public one.
   */
  read<Item extends InheritedItem>(id: string, item: Item): InheritedReading<Item> {
    this.demand(id, item)
    const theme = this.store.getTheme()
    const publicValue = publicValues(theme)[item]
    const own = ownValues(theme.overrides, id)[item]
    return { value: own ?? publicValue, isOwn: own !== undefined, publicValue }
  }

  /**
   * Set an item for one component alone, even to what the public settings say.
   * @param id - a registered component; another one throws.
   * @param item - one of its items; another one throws.
   * @param value - the value; one outside the item's range throws.
   * @returns whether it was saved; if not, the component is back at what is stored.
   */
  set<Item extends InheritedItem>(id: string, item: Item, value: InheritedValues[Item]): Promise<boolean> {
    this.demand(id, item)
    if (!IS_VALID[item](value)) {
      throw new HarnessError(`${String(value)} is no value for ${item}`, APPEARANCE_VALUE_INVALID)
    }
    const stored = typeof value === 'string' && item === 'codeFontFamily' ? normalizeFontFamily(value) : value
    return this.store.writeOverrides({ id, item, value: stored })
  }

  /**
   * Let a component follow the public settings in an item again.
   * @param id - a registered component; another one throws.
   * @param item - one of its items; another one throws.
   * @returns whether it was saved.
   */
  follow(id: string, item: InheritedItem): Promise<boolean> {
    this.demand(id, item)
    return this.store.writeOverrides({ id, item, value: undefined })
  }

  /**
   * Drop what the component of an uninstalled plugin set for itself. Switching a plugin off keeps it instead.
   * @param id - the component; one that set nothing changes nothing.
   * @returns whether it was saved.
   */
  forget(id: string): Promise<boolean> {
    return this.store.dropOverrides(id)
  }

  /**
   * Hear of every change of what a component draws by, the public settings' or its own.
   * @param id - a registered component; another one throws.
   * @param listener - called after the change.
   * @returns stop hearing.
   */
  subscribe(id: string, listener: () => void): () => void {
    const component = this.demandComponent(id)
    let last = this.lookOf(component)
    const hear = (): void => {
      if (this.components.get(id) !== component) return
      const look = this.lookOf(component)
      if (look === last) return
      last = look
      listener()
    }
    this.listeners.add(hear)
    return () => { this.listeners.delete(hear) }
  }

  /**
   * How a component is drawn, for the element around it.
   * @param id - a registered component; another one throws.
   * @returns its look; the same object until something in it changes. It can still be read after the component is taken
   *   away, for a body that is drawn once more.
   */
  look(id: string): HostObservable<ComponentLook> {
    const component = this.demandComponent(id)
    return { getSnapshot: () => this.lookOf(component), subscribe: listener => this.subscribe(id, listener) }
  }

  /**
   * The registered components that set an item themselves.
   * @param item - the item.
   * @returns them in the order they were registered.
   */
  deviations(item: InheritedItem): readonly AppearanceDeviation[] {
    const { overrides } = this.store.getTheme()
    return [...this.components.values()].flatMap(({ id, label, settingsPage, items }) => {
      const value = ownValues(overrides, id)[item]
      if (value === undefined || !items.includes(item)) return []
      return [{ id, label: label(), settingsPage, value }]
    })
  }

  private announce(): void {
    this.changes += 1
    for (const listener of [...this.listeners]) listener()
  }

  private demandComponent(id: string): AppearanceComponent {
    const component = this.components.get(id)
    if (component === undefined) throw new HarnessError(`appearance component "${id}" is not registered`, APPEARANCE_COMPONENT_UNKNOWN)
    return component
  }

  private demand(id: string, item: InheritedItem): void {
    if (this.demandComponent(id).items.includes(item)) return
    throw new HarnessError(`appearance component "${id}" does not draw by "${item}"`, APPEARANCE_ITEM_UNKNOWN)
  }

  private lookOf(component: AppearanceComponent): ComponentLook {
    const theme = this.store.getTheme()
    const drawn = this.looks.get(component)
    if (drawn?.theme === theme) return drawn.look
    const { id, items } = component
    const stored = ownValues(theme.overrides, id)
    const own: Partial<InheritedValues> = Object.fromEntries(
      items.filter(item => stored[item] !== undefined).map(item => [item, stored[item]]))
    const values = { ...publicValues(theme), ...own }
    const code: CodeLook = { theme: values.codeTheme, lineNumbers: values.codeLineNumbers, wrap: values.codeWrap }
    const next: ComponentLook = { variables: variablesOf(own), code, values }
    const look = drawn !== undefined && isSameLook(drawn.look, next) ? drawn.look : next
    this.looks.set(component, { theme, look })
    return look
  }
}

function ownValues(overrides: AppearanceOverrides, id: string): Partial<InheritedValues> {
  return Object.hasOwn(overrides, id) ? overrides[id] ?? {} : {}
}

function isSameLook(left: ComponentLook, right: ComponentLook): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
