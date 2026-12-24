/**
 * What the user set about notices, as this window has it: read from the Host's settings, and changed at once while the
 * Host still writes. A change the Host did not take goes back and can be tried again.
 * @module
 */
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { Config } from '../index.ts'
import { DEFAULT_OUTSIDE_MODE, type OutsideMode } from '../settings.ts'

/** The values themselves. */
interface PreferenceValues {
  readonly muted: readonly string[]
  readonly system: OutsideMode
}

const DEFAULTS: PreferenceValues = { muted: [], system: DEFAULT_OUTSIDE_MODE }

/** One change the user asks for. */
export type PreferenceChange =
  | { readonly field: 'muted'; readonly kind: string; readonly isMuted: boolean }
  | { readonly field: 'system'; readonly mode: OutsideMode }

/** The preferences as they hold now. */
export interface PreferencesView extends PreferenceValues {
  /** The last change, when it was not saved. */
  readonly failed?: PreferenceChange
}

/** Where changes are written: the plugin's form over the Host's settings. */
export type PreferenceWriter = Pick<ConfigForm<PreferenceValues>, 'set' | 'unset'>

/** The preferences of this window. */
export class NoticePreferences {
  /** What the user asked for and the Host has not sent back yet. */
  private wanted: Partial<PreferenceValues> = {}
  private failed: PreferenceChange | undefined
  private writesUnderWay = 0
  private readonly current: ValueSource<PreferencesView>
  /** What holds now, a change being written included. */
  readonly view: HostObservable<PreferencesView>

  /**
   * @param config - the plugin's synced configuration.
   * @param writer - its form.
   */
  constructor(private readonly config: SyncedConfig<Config>, private readonly writer: PreferenceWriter) {
    this.current = new ValueSource<PreferencesView>(this.read(), deepEqualJson)
    this.view = this.current
  }

  /** @returns stop following the Host's settings. */
  follow(): () => void {
    const update = (): void => {
      if (this.writesUnderWay === 0) this.wanted = {}
      this.publish()
    }
    const releases = [this.config.muted.subscribe(update), this.config.system.subscribe(update)]
    return () => { for (const release of releases) release() }
  }

  /** @param change - what the user asks for; it holds at once, and goes back when the Host does not take it. */
  async change(change: PreferenceChange): Promise<void> {
    this.wanted = { ...this.wanted, ...this.changed(change) }
    this.failed = undefined
    this.writesUnderWay += 1
    this.publish()
    const isSaved = await this.write(change.field)
    this.writesUnderWay -= 1
    if (!isSaved) {
      this.wanted = {}
      this.failed = change
    }
    const hasArrived = this.writesUnderWay === 0 && deepEqualJson({ ...this.synced(), ...this.wanted }, this.synced())
    // Saved, the change is held until the synced configuration has it too, so nothing flickers back in between.
    if (hasArrived) this.wanted = {}
    this.publish()
  }

  /** Ask once more for the change that was not saved. */
  retry(): void {
    if (this.failed !== undefined) void this.change(this.failed)
  }

  /** The user left the page: a change that was not saved is no longer offered again. */
  forgetFailure(): void {
    this.failed = undefined
    this.publish()
  }

  private changed(change: PreferenceChange): Partial<PreferenceValues> {
    if (change.field === 'system') return { system: change.mode }
    const others = this.current.getSnapshot().muted.filter(kind => kind !== change.kind)
    return { muted: change.isMuted ? [...others, change.kind] : others }
  }

  private async write(field: keyof PreferenceValues): Promise<boolean> {
    const value = this.current.getSnapshot()[field]
    const isDefault = deepEqualJson(value, DEFAULTS[field])
    try {
      return await (isDefault ? this.writer.unset(field) : this.writer.set(field, value))
    } catch (error) {
      console.error(`notices: ${field} was not saved`, error)
      return false
    }
  }

  private synced(): PreferenceValues {
    return { muted: this.config.muted.get() ?? DEFAULTS.muted, system: this.config.system.get() ?? DEFAULTS.system }
  }

  private read(): PreferencesView {
    return { ...this.synced(), ...this.wanted, ...this.failed === undefined ? {} : { failed: this.failed } }
  }

  private publish(): void {
    this.current.set(this.read())
  }
}
