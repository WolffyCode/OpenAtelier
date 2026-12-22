/** An input method spelling a word in one card's conversation, for whoever must not cut it short. */
export class Composition {
  private word: PromiseWithResolvers<void> | undefined

  /** The input method began a word. */
  start(): void {
    this.word ??= Promise.withResolvers()
  }

  /** The word is in the text or given up, or its input is gone. */
  end(): void {
    this.word?.resolve()
    this.word = undefined
  }

  /**
   * Wait until no word is being spelled.
   * @param signal - ends the waiting.
   * @returns at once, when the word now being spelled ends, or when the signal aborts.
   */
  async ended(signal: AbortSignal): Promise<void> {
    if (this.word === undefined || signal.aborted) return
    const givenUp = Promise.withResolvers<void>()
    const giveUp = (): void => { givenUp.resolve() }
    signal.addEventListener('abort', giveUp)
    await Promise.race([this.word.promise, givenUp.promise])
    signal.removeEventListener('abort', giveUp)
  }
}
