import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import clsx from 'clsx'
import { foldedLines, useCodeFold } from './code-fold.tsx'
import { CodeFrame, CodeLanguage, type CodeToolbarLabels } from './CodeFrame.tsx'
import frameCss from './CodeFrame.module.css'
import {
  grammarLoadCount,
  highlightLines,
  subscribeGrammarLoaded,
  type HighlightSpan,
} from './markdown/highlight.ts'
import { useViewportHighlighting } from './markdown/useViewportHighlighting.ts'
import css from './ReadBlock.module.css'

/** One line of the read window: its file line number and its text (no trailing newline). */
export interface ReadBlockLine {
  /** 1-based line number in the file (a window past an offset keeps the file's own numbering). */
  number: number
  /** The line's text, already truncated to the read tool's per-line cap. */
  text: string
}

export interface ReadBlockProps {
  /** Banner label (the file path, or a tool-supplied replacement title); omitted draws no label. */
  label?: string | undefined
  /** The returned window's lines, in file order, each keeping its file line number. */
  lines: readonly ReadBlockLine[]
  /** Localized chrome supplied by the owning render site. */
  labels: ReadBlockLabels
  /** Exact total line count in the file, for the "showing N of M" note when the read is a window. */
  totalLines: number
  /** Grammar hint (a file-extension-derived language id); unknown or absent = plain monospace. */
  lang?: string | undefined
  /** Extra class merged onto the wrapper (callers position; this component draws). */
  className?: string | undefined
}

/** Localized chrome for {@link ReadBlock}. */
export interface ReadBlockLabels extends CodeToolbarLabels {
  window: (shown: number, total: number) => string
  copy: string
  copied: string
}

function renderSpans(spans: readonly HighlightSpan[]) {
  return spans.map((span, index) => <span key={index} style={span.style}>{span.text}</span>)
}

/**
 * Render a read tool result as a line-numbered, optionally syntax-highlighted
 * file view.
 * @param props - see {@link ReadBlockProps}.
 * @returns the read block element.
 */
export function ReadBlock({
  label,
  labels,
  lines,
  totalLines,
  lang,
  className,
}: ReadBlockProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const highlighting = useViewportHighlighting(rootRef, lang)
  // Whole-window highlighting preserves multiline grammar context; copy uses
  // the same text without gutter or banner chrome.
  const raw = useMemo(() => lines.map(line => line.text).join('\n'), [lines])
  // Re-render when a lazy grammar finishes loading, so a read card that showed
  // plain text while its language's grammar imported picks up highlighting. The
  // snapshot value is opaque; only its change across renders drives the memo.
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  const highlighted = useMemo(
    () => highlighting ? highlightLines(raw, lang) : undefined,
    [highlighting, raw, lang, loaded],
  )
  const [wrapped, setWrapped] = useState(false)
  const onWrap = useCallback(() => { setWrapped(value => !value) }, [])
  const fold = useCodeFold(rootRef, lines.length, false)
  // A read is a window when its returned lines are fewer than the file's total;
  // the note states that so a reader is not misled that the file ends here.
  const windowed = lines.length < totalLines

  const renderLines = (start: number, end: number) => lines.slice(start, end).map((line, index) => {
    const spans = highlighted?.[start + index]
    return (
      <div key={line.number} className={css.line}>
        <span className={css.gutter} aria-hidden>{line.number}</span>
        <span className={css.content}>{spans === undefined ? line.text : renderSpans(spans)}</span>
      </div>
    )
  })

  const gutterDigits = lines.reduce((digits, line) => Math.max(digits, String(line.number).length), 3)
  return (
    <CodeFrame
      rootRef={rootRef} className={clsx(css.block, className)} style={{ '--dsl-read-gutter': `${gutterDigits}ch` } as CSSProperties}
      hooks={{ 'data-read': '' }}
      heading={<>
        <CodeLanguage lang={lang} codeLabel={labels.codeLabel} />
        {label !== undefined && <span className={frameCss.title} title={label}>{label}</span>}
      </>}
      status={windowed ? <span className={frameCss.status}>{labels.window(lines.length, totalLines)}</span> : undefined}
      labels={labels} copyLabel={labels.copy} copiedLabel={labels.copied}
      // Empty files must not replace the clipboard with empty text.
      copyText={lines.length > 0 ? raw : undefined}
      wrapped={wrapped} onWrap={onWrap} lineCount={lines.length}
    >
      {lines.length > 0 ? foldedLines(fold, lines.length, labels, renderLines) : undefined}
    </CodeFrame>
  )
}
