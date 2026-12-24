import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import { useCodeBody } from './code-fragment.tsx'
import { CodeFrame, CodeLanguage, type CodeToolbarLabels } from './CodeFrame.tsx'
import { useCodeLook } from './code-look.tsx'
import frameCss from './CodeFrame.module.css'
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
  // Whole-window highlighting preserves multiline grammar context; copy uses
  // the same text without gutter or banner chrome.
  const raw = useMemo(() => lines.map(line => line.text).join('\n'), [lines])
  const numbers = useMemo(() => lines.map(line => line.number), [lines])
  const look = useCodeLook()
  const [ownWrap, setOwnWrap] = useState<boolean>()
  const wrapped = ownWrap ?? look.wrap
  const onWrap = useCallback(() => { setOwnWrap(!wrapped) }, [wrapped])
  const { body, modes, hasLines } = useCodeBody({ rootRef, text: raw, lang, path: label, streaming: false, numbers, canFold: true, labels })
  // A read is a window when its returned lines are fewer than the file's total;
  // the note states that so a reader is not misled that the file ends here.
  const windowed = lines.length < totalLines

  const gutterDigits = lines.reduce((digits, line) => Math.max(digits, String(line.number).length), 3)
  return (
    <CodeFrame
      rootRef={rootRef} className={clsx(css.block, className)} style={{ '--dsl-read-gutter': `${gutterDigits}ch` } as CSSProperties}
      hooks={{ 'data-read': '', 'data-code-gutter': look.lineNumbers ? undefined : 'none' }}
      heading={<>
        <CodeLanguage lang={lang} codeLabel={labels.codeLabel} />
        {label !== undefined && <span className={frameCss.title} title={label}>{label}</span>}
      </>}
      status={<>
        {windowed && <span className={frameCss.status}>{labels.window(lines.length, totalLines)}</span>}
        {modes}
      </>}
      labels={labels} copyLabel={labels.copy} copiedLabel={labels.copied}
      // Empty files must not replace the clipboard with empty text.
      copyText={lines.length > 0 ? raw : undefined}
      wrapped={wrapped} onWrap={hasLines ? onWrap : undefined} lineCount={lines.length}
    >
      {lines.length > 0 ? body : undefined}
    </CodeFrame>
  )
}
