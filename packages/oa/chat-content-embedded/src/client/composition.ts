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

  /** @returns when no word is being spelled: at once, or when the one now being spelled ends. */
  ended(): Promise<void> {
    return this.word?.promise ?? Promise.resolve()
  }
}
