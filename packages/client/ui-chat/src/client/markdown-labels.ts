/** Localized copy adapters for Cordis-free Markdown primitives. */

import { codeToolbarLabels, markdownTableLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { JsonBlockLabels, MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from './contract/slots.ts'

/** The words of a code frame. */
function codeLabels(t: ChatViewSlotProps['t']) {
  return { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: codeToolbarLabels(t) }
}

/**
 * Build the words of a block of data the conversation has no view for.
 * @param t - Chat locale seat.
 * @returns the block's labels.
 */
export function jsonBlockLabels(t: ChatViewSlotProps['t']): JsonBlockLabels {
  return { ...codeLabels(t), truncatedLabel: total => t('json.truncated', { total }) }
}

/**
 * Build the complete Markdown chrome copy for one locale revision.
 * @param t - Chat locale seat.
 * @returns Labels for code fences and footnotes.
 */
export function markdownLabels(t: ChatViewSlotProps['t']): MarkdownLabels {
  return {
    code: codeLabels(t),
    footnotes: t('markdown.footnotes'),
    table: markdownTableLabels(t),
  }
}
