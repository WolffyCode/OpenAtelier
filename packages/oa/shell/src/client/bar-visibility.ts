/**
 * Hiding the bars (S11 1.4 第 8 条, ⇧⌘\): the side and bottom bars and the top row's buttons go, the window buttons
 * and the canvas button stay. The pointer at an edge brings nothing out; ⇧⌘\ or the canvas's 「显示边栏」 shows them
 * again. Whether they are hidden is kept on the device, like the layout.
 * @module
 */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { BarVisibility } from '../contract.ts'
import type { DeviceStorage } from './bar-layout.ts'

/** The shell's command that hides and shows the bars. */
export const TOGGLE_BARS_COMMAND = 'openatelier.shell.bars.toggle-hidden' as ShortcutCommandId
/** The command's icon (S8), in the search panel's commands. */
export const TOGGLE_BARS_ICON: IconName = 'general/hide'

/** Where 「隐藏边栏」 is kept on this device. */
const STORAGE_KEY = 'openatelier.shell.bars-hidden'
/** What is stored while the bars are hidden; nothing is stored while they show. */
const HIDDEN_VALUE = 'hidden'

const SHOWN: BarVisibility = { isHidden: false }
const HIDDEN: BarVisibility = { isHidden: true }

/** Whether the bars are hidden on this client; the shell is its only writer. */
export class BarVisibilityStore implements HostObservable<BarVisibility> {
  private visibility: BarVisibility
  private readonly listeners = new Set<() => void>()

  /** @param storage - the device's storage. */
  constructor(private readonly storage: DeviceStorage) {
    this.visibility = this.read() ? HIDDEN : SHOWN
  }

  getSnapshot = (): BarVisibility => this.visibility

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Hide the bars, or show them again. */
  toggleHidden(): void {
    const isHidden = !this.visibility.isHidden
    this.keep(isHidden)
    this.publish(isHidden ? HIDDEN : SHOWN)
  }

  private read(): boolean {
    try {
      return this.storage.getItem(STORAGE_KEY) === HIDDEN_VALUE
    } catch (error) {
      // Storage off: the bars show, as they do on a new device.
      console.warn('oa-shell: cannot read whether the bars are hidden', error)
      return false
    }
  }

  private keep(isHidden: boolean): void {
    try {
      if (isHidden) this.storage.setItem(STORAGE_KEY, HIDDEN_VALUE)
      else this.storage.removeItem(STORAGE_KEY)
    } catch (error) {
      // The device refused: the bars still hide or show in this window; it just is not remembered.
      console.warn('oa-shell: cannot keep whether the bars are hidden', error)
    }
  }

  private publish(visibility: BarVisibility): void {
    this.visibility = visibility
    for (const listener of this.listeners) listener()
  }
}
