/**
 * Initial resize delivery from jsdom's modeled offsets; geometry/timing suites supply their own observers. jsdom has no
 * font loading either: its document gets a font set whose fonts are in from the start, an event target like the real
 * one, so code waiting on `document.fonts.ready` goes on at once and code listening for `loadingdone` hears nothing.
 */
import { afterAll, beforeEach } from 'vitest'

const original = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
let installed = false
let fontsInstalled = false

/** The font set of a document whose fonts never load: all in already, so it never fires an event. */
class LoadedFontFaceSet extends EventTarget {
  readonly status = 'loaded'
  readonly ready: Promise<LoadedFontFaceSet> = Promise.resolve(this)
}

class TestResizeObserver implements ResizeObserver {
  private readonly targets = new Set<Element>()

  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element): void {
    if (this.targets.has(target)) return
    this.targets.add(target)
    const width = target instanceof HTMLElement ? target.offsetWidth : 0
    const height = target instanceof HTMLElement ? target.offsetHeight : 0
    const size = [{ inlineSize: width, blockSize: height }]
    this.callback([{
      target, contentRect: new DOMRectReadOnly(0, 0, width, height),
      borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size,
    }], this)
  }

  unobserve(target: Element): void { this.targets.delete(target) }

  disconnect(): void { this.targets.clear() }
}

beforeEach(() => {
  if (typeof document !== 'undefined' && typeof ResizeObserver === 'undefined') {
    // Establish the per-environment default, so vi.unstubAllGlobals restores it.
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: TestResizeObserver })
    installed = true
  }
  if (typeof document !== 'undefined' && !('fonts' in document)) {
    Object.defineProperty(document, 'fonts', { configurable: true, value: new LoadedFontFaceSet() })
    fontsInstalled = true
  }
})

afterAll(() => {
  if (fontsInstalled) Reflect.deleteProperty(document, 'fonts')
  if (!installed) return
  if (original === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
  else Object.defineProperty(globalThis, 'ResizeObserver', original)
})
