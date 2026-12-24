/** Notices outside the window in a browser: its own notifications, which it shows for https and localhost only. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { NoticeKey } from '../contract.ts'
import type { OutsideAccess, OutsideNotice, OutsideNotifier } from './outside.ts'

/** The windows of this address ask each other here which one is in front. */
const FRONT_CHANNEL = 'openatelier.notices.front'
const WHO_IS_IN_FRONT = 'who'
const I_AM_IN_FRONT = 'me'
/** Another window in front answers well within this. */
const FRONT_ANSWER_MS = 200

const ACCESS_OF_PERMISSION = { granted: 'ready', default: 'undecided', denied: 'refused' } as const satisfies Record<NotificationPermission, OutsideAccess>

function accessNow(): OutsideAccess {
  if (!window.isSecureContext) return 'insecure'
  if (!('Notification' in window)) return 'unsupported'
  return ACCESS_OF_PERMISSION[Notification.permission]
}

/** The browser's notifications. */
export class BrowserNotifier implements OutsideNotifier {
  readonly place = 'browser'
  private readonly state = new ValueSource<OutsideAccess>(accessNow())
  readonly access: HostObservable<OutsideAccess> = this.state
  private readonly shown = new Map<NoticeKey, Notification>()
  /** Notices to show once it is known that no window is in front. */
  private readonly waiting = new Map<NoticeKey, OutsideNotice>()
  private readonly listeners = new Set<(key: NoticeKey) => void>()
  private readonly windows = new BroadcastChannel(FRONT_CHANNEL)
  private waitTimer: ReturnType<typeof setTimeout> | undefined

  /** @returns stop following the permission and answering the other windows. */
  follow(): () => void {
    this.windows.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === WHO_IS_IN_FRONT && document.hasFocus()) this.windows.postMessage(I_AM_IN_FRONT)
      if (data === I_AM_IN_FRONT) this.waiting.clear()
    }
    const update = (): void => { this.state.set(accessNow()) }
    let permission: PermissionStatus | undefined
    let isReleased = false
    if (this.state.getSnapshot() !== 'insecure') {
      navigator.permissions.query({ name: 'notifications' }).then((status) => {
        if (isReleased) return
        permission = status
        status.addEventListener('change', update)
      }).catch((error: unknown) => { console.warn('notices: the browser does not follow its notification permission', error) })
    }
    return () => {
      isReleased = true
      permission?.removeEventListener('change', update)
      clearTimeout(this.waitTimer)
      this.windows.close()
      for (const notification of this.shown.values()) notification.close()
    }
  }

  show(notice: OutsideNotice): void {
    if (accessNow() !== 'ready' || document.hasFocus()) return
    this.waiting.set(notice.key, notice)
    if (this.waitTimer !== undefined) return
    this.windows.postMessage(WHO_IS_IN_FRONT)
    this.waitTimer = setTimeout(() => {
      this.waitTimer = undefined
      const notices = [...this.waiting.values()]
      this.waiting.clear()
      for (const waited of notices) this.showNow(waited)
    }, FRONT_ANSWER_MS)
  }

  close(key: NoticeKey): void {
    this.waiting.delete(key)
    this.shown.get(key)?.close()
    this.shown.delete(key)
  }

  ask(): void {
    if (accessNow() !== 'undecided') return
    Notification.requestPermission().then(() => { this.state.set(accessNow()) }).catch((error: unknown) => {
      console.error('notices: the browser did not ask for its notification permission', error)
    })
  }

  onOpened(listener: (key: NoticeKey) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private showNow({ key, title, body }: OutsideNotice): void {
    // Several windows on this address show the same notice: under one tag the browser shows it once.
    const notification = new Notification(title, { body, tag: key })
    this.shown.set(key, notification)
    notification.onclick = () => {
      window.focus()
      this.close(key)
      for (const listener of this.listeners) listener(key)
    }
  }
}
