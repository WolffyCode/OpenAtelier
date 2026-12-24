/** Data a conversation has no view for, shown as JSON in the code frame. */

import { useMemo } from 'react'
import type { CodeToolbarLabels } from '../CodeFrame.tsx'
import { CodeBlock } from './CodeBlock.tsx'
import type { MarkdownCodeLabels } from './render.tsx'

const MAX_CHARS = 20_000

/** Localized words of a JSON block: those of the code frame, and the note under a payload cut short. */
export interface JsonBlockLabels extends MarkdownCodeLabels {
  readonly toolbarLabels: CodeToolbarLabels
  /** Footer appended when the body exceeds the character cap, given the full length. */
  readonly truncatedLabel: (total: number) => string
}

/** The payload as indented JSON; what JSON cannot hold falls back to its string form. */
function jsonText(payload: unknown): string {
  try {
    // lib typing hides stringify's undefined arm (undefined/function/symbol payloads).
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    return JSON.stringify(payload, null, 2) ?? String(payload)
  } catch {
    return String(payload)
  }
}

/**
 * Show a payload under its name; the reader opens it.
 * @param props.label - what the payload is.
 * @param props.payload - the data.
 * @param props.defaultOpen - whether it starts open.
 * @param props.labels - localized words.
 * @returns the framed JSON.
 */
export function JsonBlock({ label, payload, defaultOpen = false, labels }: {
  label: string
  payload: unknown
  defaultOpen?: boolean
  labels: JsonBlockLabels
}) {
  const { truncatedLabel, ...codeLabels } = labels
  const text = useMemo(() => jsonText(payload), [payload])
  const shown = text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n${truncatedLabel(text.length)}` : text
  return <CodeBlock {...codeLabels} title={label} lang="json" lineNumbers={false} code={shown} copyText={text} startsClosed={!defaultOpen} />
}
