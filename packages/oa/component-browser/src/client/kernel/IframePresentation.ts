/** Iframe DOM and revision-tagged load observations. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_BROWSER_VIEWPORT_MISSING } from '../../error-codes.ts'
import css from '../view/browser.module.css'
import type { BrowserPresentation } from './BrowserPresentation.ts'
import type { BrowserTarget } from './url.ts'

/**
 * Fixed iframe policy; top navigation and downloads are not granted directly. DSH's value, unchanged: the desktop's
 * policy is the Electron main process's, not this attribute.
 */
export const WEB_BROWSER_SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox'

interface IframeDocument {
  readonly target: BrowserTarget
  readonly revision: number
  readonly sandboxed: boolean
}

/** Reports only what an iframe can observe without inspecting cross-origin content. */
export interface IframePresentationEvents {
  readonly loaded: (revision: number) => void
  readonly failed: (revision: number) => void
  readonly remounted: () => void
}

/** Owns the iframe element; navigation and history remain in IframeImpl. */
export class IframePresentation implements BrowserPresentation {
  private host: HTMLElement | undefined
  private element: HTMLIFrameElement | undefined
  private document: IframeDocument | undefined
  private rendered = false

  /** @param events - provider-owned load and remount callbacks. */
  constructor(private readonly events: IframePresentationEvents) {}

  /** @param viewportId - mounted placeholder. @returns removes only the iframe presentation. */
  mount(viewportId: string): () => void {
    const host = document.getElementById(viewportId)
    if (host === null) {
      throw new HarnessError('browser: the page has no viewport to be shown in', OA_BROWSER_VIEWPORT_MISSING)
    }
    this.element?.remove()
    this.element = undefined
    this.host = host
    if (this.rendered) this.events.remounted()
    else this.render()
    return () => {
      if (this.host !== host) return
      this.element?.remove()
      this.element = undefined
      this.host = undefined
    }
  }

  /**
   * Retain the prepared document and render it when a container is mounted.
   * @param value - prepared document and event generation.
   */
  show(value: IframeDocument): void {
    this.document = value
    this.render()
  }

  /** Remove the owned DOM and retained presentation data. */
  dispose(): void {
    this.element?.remove()
    this.element = undefined
    this.host = undefined
    this.document = undefined
  }

  private render(): void {
    const current = this.document
    const host = this.host
    if (current === undefined || host === undefined) return
    this.element?.remove()
    const element = document.createElement('iframe')
    element.className = css.frame as string
    element.src = current.target.url
    element.title = current.target.title
    element.referrerPolicy = 'no-referrer'
    // DSH's shortcuts know a trusted embedded page by this attribute and forward a desktop guest's keys by it.
    element.dataset.sidebarBrowserFrame = 'iframe'
    if (current.sandboxed) element.setAttribute('sandbox', WEB_BROWSER_SANDBOX)
    element.addEventListener('load', () => {
      if (this.element === element) this.events.loaded(current.revision)
    })
    element.addEventListener('error', () => {
      if (this.element === element) this.events.failed(current.revision)
    })
    this.element = element
    this.rendered = true
    host.append(element)
  }
}
