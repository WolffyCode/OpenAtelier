/** Localized copy adapters for Cordis-free UI primitives used by Tool cards. */

import { codeToolbarLabels, markdownTableLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  DiffBlockLabels,
  MarkdownLabels,
  ReadBlockLabels,
  SearchBlockLabels,
  WebBlockLabels,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

type T = TranslateNS<'conversation'>

/**
 * Build localized Markdown chrome labels.
 * @param t - Conversation locale seat.
 * @returns Markdown chrome labels.
 */
export function markdownLabels(t: T): MarkdownLabels {
  return {
    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: codeToolbarLabels(t) },
    footnotes: t('markdown.footnotes'),
    table: markdownTableLabels(t),
  }
}

/**
 * Build localized diff-card chrome labels.
 * @param t - Conversation locale seat.
 * @returns Diff-card chrome labels.
 */
export function diffBlockLabels(t: T): DiffBlockLabels {
  return {
    ...codeToolbarLabels(t),
    copy: t('copy'),
    copied: t('copied'),
  }
}

/**
 * Build localized read-card chrome labels.
 * @param t - Conversation locale seat.
 * @returns Read-card chrome labels.
 */
export function readBlockLabels(t: T): ReadBlockLabels {
  return {
    ...codeToolbarLabels(t),
    window: (shown, total) => t('read.window', { shown, total }),
    copy: t('copy'),
    copied: t('copied'),
  }
}

/**
 * Build localized search-card chrome labels.
 * @param t - Conversation locale seat.
 * @returns Search-card chrome labels.
 */
export function searchBlockLabels(t: T): SearchBlockLabels {
  return {
    pathsSummary: (shown, total, truncated) => t(
      truncated ? 'search.paths.truncated' : 'search.paths',
      { shown, total },
    ),
    matchesSummary: (shown, total, files, truncated) => t(
      truncated ? 'search.matches.truncated' : 'search.matches',
      { shown, total, files },
    ),
    copy: t('copy'),
    copied: t('copied'),
    noResults: t('search.noResults'),
    collapseAria: t('search.collapseAria'),
    expandAria: count => t('search.expandAria', { count }),
    collapse: t('collapse'),
    expand: count => t('search.expandRest', { count }),
  }
}

/**
 * Build localized web-card chrome labels.
 * @param t - Conversation locale seat.
 * @returns Web-card chrome labels.
 */
export function webBlockLabels(t: T): WebBlockLabels {
  return {
    noResults: t('web.noResults'),
    sourcesTruncated: t('web.sourcesTruncated'),
    http: t('web.http'),
    contentTruncated: t('web.contentTruncated'),
    markdown: markdownLabels(t),
  }
}
