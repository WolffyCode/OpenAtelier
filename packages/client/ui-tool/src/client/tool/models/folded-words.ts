/** Words a closed Tool row keeps off the page, for a find to look through. @module */
import { plainAnsiText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { parsedToolCall } from './raw-tool-call.ts'
import type { ToolCallBlock } from './tool-call-model.ts'

function collect(value: unknown, words: string[]): void {
  // Output keeps its escapes, which would stand between the letters of a word printed in several colors.
  if (typeof value === 'string') words.push(plainAnsiText(value))
  else if (typeof value === 'object' && value !== null) {
    for (const part of Object.values(value)) collect(part, words)
  }
}

/**
 * Read every text in what a row draws.
 * @param values - texts and card models.
 * @returns the texts, one after the other.
 */
export function wordsIn(...values: readonly unknown[]): string {
  const words: string[] = []
  collect(values, words)
  return words.join('\n')
}

/**
 * Read what the rows of a call and of the calls inside it show, whichever views draw them.
 * @param block - the call.
 * @returns what it was given, as text and as JSON, and what it returned.
 */
export function callWords(block: ToolCallBlock): string {
  const args = parsedToolCall(block)?.args
  const returned = 'kind' in block ? [block.content, block.error, block.meta] : []
  return wordsIn(args, JSON.stringify(args, null, 2), returned, block.subCalls.map(callWords))
}
