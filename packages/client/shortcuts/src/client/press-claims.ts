/**
 * One key press dispatches once on macOS Desktop, whichever adapter sees it. A Command combination pressed while an input
 * method composes reaches the page alone: Chromium sends it as VKEY_PROCESSKEY (keyCode 229) marked skip_if_unhandled, so it
 * skips before-input-event and the menu, and the DOM adapter dispatches it. When the input method ends that composition
 * with edit commands, Chromium also sends the same press on to before-input-event, and the native adapter must not run it
 * again; that is the one press both adapters see (Chromium content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm,
 * `delayEventUntilAfterImeComposition`).
 * @module
 */

/** Which adapter saw a press. */
export type PressSource = 'dom' | 'native'

/** The other adapter's report of the same press comes within this long; a later one is a new press. */
export const SAME_PRESS_MS = 1000

/** The press each adapter last dispatched, until it is released or another key is pressed. */
export class PressClaims {
  private held: { readonly source: PressSource; readonly chord: string; readonly at: number } | undefined

  /**
   * Claim a press for an adapter about to dispatch it; the other adapter's report of the same press is refused.
   * @param source - the adapter about to dispatch.
   * @param chord - the press's code and modifiers (`chordOf`).
   * @param now - current monotonic milliseconds.
   * @returns whether it dispatches: not when the other adapter already dispatched this press.
   */
  take(source: PressSource, chord: string, now: number): boolean {
    const held = this.held
    const isSamePress = held !== undefined && held.source !== source && held.chord === chord && now - held.at < SAME_PRESS_MS
    if (isSamePress) {
      this.held = undefined
      return false
    }
    this.held = { source, chord, at: now }
    return true
  }

  /**
   * The page saw a key go down or up: releasing the held press's key, or pressing another key, ends it.
   * @param chord - the key's code and modifiers, as `chordOf` writes them.
   * @param isRelease - whether the key went up.
   */
  noteKey(chord: string, isRelease: boolean): void {
    const held = this.held
    if (held === undefined) return
    const isHeldKey = codeOf(held.chord) === codeOf(chord)
    if (isRelease ? isHeldKey : !isHeldKey) this.held = undefined
  }

  /** The window lost focus: no press is held. */
  release(): void {
    this.held = undefined
  }
}

/** The key and modifiers of a press, as both adapters report them. */
export interface PressKeys {
  readonly code: string
  readonly control: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly meta: boolean
}

/**
 * Name a press by its key and modifiers, so both adapters' reports of it compare equal.
 * @param press - the code and modifiers of a press.
 * @returns one string for the same key with the same modifiers.
 */
export function chordOf(press: PressKeys): string {
  const modifiers = [press.control, press.alt, press.shift, press.meta].map(isHeld => (isHeld ? '1' : '0')).join('')
  return `${press.code}/${modifiers}`
}

function codeOf(chord: string): string {
  return chord.slice(0, chord.lastIndexOf('/'))
}
