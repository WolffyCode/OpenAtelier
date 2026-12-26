/** Prompt positions belong to one timeline generation. */
export interface PromptIndex {
  readonly epoch: string
  readonly prompts: readonly { readonly seq: number; readonly preview: string; readonly timestamp: string }[]
}

/** A single conversation's outline. Its reader supplies the pages and reveals the exact prompt. */
export class PromptOutline {
  private revision = 0
  private selection = 0
  private current: PromptIndex | undefined

  /** Forget the old generation, including any page still on its way. */
  clear(): void {
    this.revision++
    this.selection++
    this.current = undefined
  }

  /** @returns The accepted index, or undefined when the request was superseded. */
  async refresh(epoch: string, read: () => Promise<PromptIndex>): Promise<PromptIndex | undefined> {
    if (this.current?.epoch !== epoch) this.clear()
    const revision = ++this.revision
    const index = await read()
    if (revision !== this.revision || index.epoch !== epoch) return undefined
    this.current = index
    return index
  }

  /** @returns Whether the current selection was reached in the requested generation. */
  async jump(
    epoch: string, seq: number, reveal: (seq: number) => boolean,
    load: (cursor: { epoch: string; seq: number }, limit: number) => Promise<string>,
  ): Promise<boolean> {
    if (this.current?.epoch !== epoch || !this.current.prompts.some(prompt => prompt.seq === seq)) return false
    const selection = ++this.selection
    if (reveal(seq)) return true
    // Paseo places half a page after the prompt. The before cursor itself is exclusive.
    const pageSize = 40
    const loaded = await load({ epoch, seq: seq + pageSize / 2 + 1 }, pageSize)
    return selection === this.selection && loaded === epoch && this.current?.epoch === epoch && reveal(seq)
  }
}
