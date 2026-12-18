/**
 * What the page shows from the first frame until the application mounts. The product draws it: the boot kernel only
 * tells it how far the boot got, and it has no framework, as React arrives only with the UI renderer.
 * @module @deepseek-ai/dsh-client-web/src/boot-screen
 */

/** The page from the first frame until the application takes over. */
export interface BootScreen {
  /** The application has mounted: the screen gets out of its way. */
  handOff(): void
  /**
   * The boot failed and stops here; the screen reports it and stays.
   * @param message - the failure report.
   */
  fail(message: string): void
  /** Take the screen off the page, whatever it shows. */
  dispose(): void
}

/** A screen for carriers without a product's own (tests, viewers): blank while booting, the failure as text. */
export class PlainBootScreen implements BootScreen {
  private readonly root: HTMLDivElement

  /** @param container - the application's mount point. */
  constructor(container: HTMLElement) {
    this.root = document.createElement('div')
    this.root.dataset.dshBoot = ''
    container.append(this.root)
  }

  handOff(): void {}

  fail(message: string): void {
    this.root.textContent = message
  }

  dispose(): void {
    this.root.remove()
  }
}
