/** Navigation consumed by the workspace while the window has no sidebar or global panels. */
import type { ILayout, MainPanelId, PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'

const warningPrefix = 'oa-shell: layout compat:'
const selection: PanelInfo = Object.freeze({ activePanelId: null })

/** Keep the conversation surface active for the entire frame lifetime. */
export class ShellLayout implements ILayout {
  private navigation?: AbortController
  readonly panelInfo = {
    getSnapshot: () => selection,
    subscribe: () => () => {},
  }

  selectPanel(id: MainPanelId | null): void {
    if (id !== null) {
      console.warn(warningPrefix, 'selectPanel', id)
      return
    }
    this.navigation?.abort()
  }

  beginNavigation(): AbortSignal {
    const previous = this.navigation
    this.navigation = new AbortController()
    const signal = this.navigation.signal
    previous?.abort()
    return signal
  }

  toggleSidebar(): void {
    console.warn(warningPrefix, 'toggleSidebar')
  }

  openRightbar(): void {
    console.warn(warningPrefix, 'openRightbar')
  }

  closeRightbar(): void {
    console.warn(warningPrefix, 'closeRightbar')
  }

  /** Cancel work owned by a frame that has left the window. */
  dispose(): void {
    this.navigation?.abort()
  }
}
