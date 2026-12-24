/**
 * Notices outside the window: which ones also go to the system's notification center, and taking them back once they
 * are read, dealt with or gone. How one is shown there belongs to what runs the page: the desktop application
 * (`desktop-notifier.ts`) or a browser (`browser-notifier.ts`).
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NoticeKey, NoticeLevel } from '../contract.ts'
import type { OutsideMode } from '../settings.ts'

/** A notice as the system shows it. */
export interface OutsideNotice {
  readonly key: NoticeKey
  readonly title: string
  readonly body: string
}

/**
 * Whether the system shows notices of this page: `ready` it does as far as is known; `undecided` the user has not been
 * asked yet; `refused` it was told not to; `insecure` a browser only does it for https and localhost; `unsupported`
 * this browser cannot.
 */
export type OutsideAccess = 'ready' | 'undecided' | 'refused' | 'insecure' | 'unsupported'

/** What shows notices outside the window. */
export interface OutsideNotifier {
  /** What the user knows it as: the notifications of macOS, of another system, or of the browser. */
  readonly place: 'mac' | 'system' | 'browser'
  readonly access: HostObservable<OutsideAccess>
  /**
   * Show a notice, unless a window of the application is in front; the same one shown from several windows shows once.
   * @param notice - what to show.
   */
  show(notice: OutsideNotice): void
  /** @param key - a notice shown; it goes. */
  close(key: NoticeKey): void
  /** Have the system ask the user for permission, if it has not yet. Call it from a press. */
  ask(): void
  /** Open where the system lets the user allow it; only where the page can. */
  readonly openSettings?: () => void
  /**
   * @param listener - called with a notice the user pressed, the window already in front.
   * @returns the disposer.
   */
  onOpened(listener: (key: NoticeKey) => void): () => void
}

/** A notice as it arrives, with what decides whether it goes outside. */
export interface OutsideOffer {
  readonly key: NoticeKey
  readonly title: string
  readonly event: string
  readonly summary?: string
  readonly level: NoticeLevel
  readonly isRead: boolean
  readonly isDoNotDisturb: boolean
}

/** The notices shown outside this window now. */
export class OutsideNotices {
  private readonly shown = new Set<NoticeKey>()

  /**
   * @param notifier - what shows them.
   * @param mode - which ones the user wants there.
   * @param bodyOf - what happened and its summary as one line, in the window's language.
   */
  constructor(
    private readonly notifier: Pick<OutsideNotifier, 'show' | 'close'>,
    private readonly mode: () => OutsideMode,
    private readonly bodyOf: (event: string, summary: string) => string,
  ) {}

  /** @param offer - a notice that arrived. */
  offer({ key, title, event, summary, level, isRead, isDoNotDisturb }: OutsideOffer): void {
    const mode = this.mode()
    const isWanted = level === 'action' ? mode !== 'off' : level === 'info' && mode === 'all' && !isDoNotDisturb
    if (!isWanted || isRead) return
    this.shown.add(key)
    this.notifier.show({ key, title, body: summary === undefined ? event : this.bodyOf(event, summary) })
  }

  /** @param isStillNew - whether a notice still asks something of the user; the others go. */
  prune(isStillNew: (key: NoticeKey) => boolean): void {
    for (const key of this.shown) {
      if (isStillNew(key)) continue
      this.shown.delete(key)
      this.notifier.close(key)
    }
  }
}
