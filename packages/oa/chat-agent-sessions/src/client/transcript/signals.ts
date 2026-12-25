/** What happens in this window while a conversation is followed, told among what the Host says of it. */

/** Signals not taken yet. */
export class Signals<T> {
  private waiting: T[] = []
  private ready = Promise.withResolvers<undefined>()

  push(signal: T): void {
    this.waiting.push(signal)
    this.ready.resolve(undefined)
  }

  /** Settles once there is one to take. */
  get some(): Promise<undefined> {
    return this.ready.promise
  }

  take(): readonly T[] {
    const taken = this.waiting
    this.waiting = []
    this.ready = Promise.withResolvers<undefined>()
    return taken
  }
}

/**
 * Follow both at once.
 * @param frames - what the Host says; its end ends this.
 * @param signals - what this window adds.
 * @returns each as it comes.
 */
export async function* interleaved<Frame, Signal>(
  frames: AsyncIterable<Frame>, signals: Signals<Signal>,
): AsyncGenerator<{ readonly frame: Frame } | { readonly signal: Signal }> {
  const reader = frames[Symbol.asyncIterator]()
  try {
    let next = reader.next()
    for (;;) {
      const result = await Promise.race([next, signals.some])
      if (result === undefined) {
        for (const signal of signals.take()) yield { signal }
        continue
      }
      if (result.done === true) return
      yield { frame: result.value }
      next = reader.next()
    }
  } finally {
    await reader.return?.()
  }
}
