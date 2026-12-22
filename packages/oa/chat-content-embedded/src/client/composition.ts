import type { SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'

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
   * Wait until no word is being spelled. Sending takes the word as it stands: the input is locked from then on, and a
   * locked input never tells that its word ended.
   * @param input - what the input is doing.
   * @returns at once, or when the word now being spelled ends.
   */
  async ended(input: Pick<SessionInput['state'], 'getSnapshot' | 'subscribe'> | undefined): Promise<void> {
    if (this.word === undefined) return
    const { promise } = this.word
    const endWhenSending = (): void => { if (input?.getSnapshot().phase === 'sending') this.end() }
    const stop = input?.subscribe(endWhenSending)
    endWhenSending()
    await promise
    stop?.()
  }
}
