/** Notices outside the window in the desktop application, whose main process shows them (`dshDesktop.notices`). */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { NoticeKey } from '../contract.ts'
import type { OutsideAccess, OutsideNotice, OutsideNotifier } from './outside.ts'

/** The part of the desktop application's bridge that is for notices. */
export interface DesktopNotices {
  show(notice: { readonly id: string; readonly title: string; readonly body: string }): void
  close(id: string): void
  ask(): void
  openSettings(): void
  isRefused(): Promise<boolean>
  onRefused(listener: (isRefused: boolean) => void): () => void
  onOpened(listener: (id: string) => void): () => void
}

/** The main process's notifications. The system tells it only when one fails that they are not allowed. */
export class DesktopNotifier implements OutsideNotifier {
  readonly place: 'mac' | 'system'
  private readonly state = new ValueSource<OutsideAccess>('ready')
  readonly access: HostObservable<OutsideAccess> = this.state

  /**
   * @param bridge - the desktop application's.
   * @param isMac - whether it runs on macOS.
   */
  constructor(private readonly bridge: DesktopNotices, isMac: boolean) {
    this.place = isMac ? 'mac' : 'system'
  }

  /** @returns stop following whether notifications are allowed. */
  follow(): () => void {
    let hasHeard = false
    const update = (isRefused: boolean): void => {
      hasHeard = true
      this.state.set(isRefused ? 'refused' : 'ready')
    }
    const release = this.bridge.onRefused(update)
    this.bridge.isRefused().then((isRefused) => { if (!hasHeard) update(isRefused) }).catch((error: unknown) => {
      console.error('notices: the desktop application does not say whether notifications are allowed', error)
    })
    return release
  }

  show({ key, title, body }: OutsideNotice): void {
    this.bridge.show({ id: key, title, body })
  }

  close(key: NoticeKey): void {
    this.bridge.close(key)
  }

  ask(): void {
    this.bridge.ask()
  }

  readonly openSettings = (): void => { this.bridge.openSettings() }

  onOpened(listener: (key: NoticeKey) => void): () => void {
    // The main process gives back the ids it was given.
    return this.bridge.onOpened((id) => { listener(id as NoticeKey) })
  }
}
