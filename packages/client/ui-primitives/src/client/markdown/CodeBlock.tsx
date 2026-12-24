import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode, Ref } from 'react'
import clsx from 'clsx'
import { foldedLines, useCodeFold } from '../code-fold.tsx'
import { useCodeBody } from '../code-fragment.tsx'
import { CodeFrame, CodeLanguage, type CodeToolbarLabels } from '../CodeFrame.tsx'
import { useCodeLook, useCodeTheme } from '../code-look.tsx'
import { useClipboardCopy } from '../use-clipboard-copy.ts'
import { diffFenceTokens, isDiffFenceLanguage, parseDiffFence, type DiffRow } from './diff-fence.ts'
import { DiffLines, diffNumberWidth } from './diff-lines.tsx'
import { grammarLoadCount, subscribeGrammarLoaded } from './highlight.ts'
import { useViewportHighlighting } from './useViewportHighlighting.ts'
import css from './CodeBlock.module.css'

export interface CodeBlockProps {
  /** The source text, rendered verbatim (trailing newline trimmed for display). */
  code: string
  /** Grammar hint (markdown fence info string or a fixed caller id); unknown = plain. */
  lang?: string | undefined
  /**
   * Render unified-diff rows: row colors by marker column, and each file's
   * removed and added sides tokenized with the language its header names.
   * Omitted, a `diff` or `patch` `lang` selects them; `true` or `false` forces
   * the choice for any `lang`.
   */
  diff?: boolean | undefined
  /**
   * The code is still growing (a streaming markdown fence): highlight through
   * a per-instance {@link StreamingHighlightSession}, which re-tokenizes only
   * appended text and keeps completed line groups (and DOM) untouched. The
   * caller must keep the component instance stable across growth (a
   * stream-stable React key); an unchanged streamed fence also retains that
   * tree when it settles. Cold settled callers get shiki's HTML.
   */
  streaming?: boolean | undefined
  /** Extra class merged onto the wrapper (callers position; this component draws). */
  className?: string | undefined
  /** Ref for the stable source-content wrapper, for owners that use it as a scrollport. */
  contentRef?: Ref<HTMLDivElement> | undefined
  /** Number the lines, leaving copied source without numbers. Defaults to the look of code here with toolbarLabels, to false without. */
  lineNumbers?: boolean | undefined
  /** Show the language and copy header; false when the caller supplies a toolbar. Defaults to true. */
  showHeader?: boolean | undefined
  /** Copy-button idle label; the owner passes localized copy (this package is cordis-free, so copy arrives via props). */
  copyLabel: string
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string
  /** Enable the shared card toolbar and spacing; omit for custom toolbar layouts. */
  toolbarLabels?: CodeToolbarLabels | undefined
  /**
   * With toolbarLabels, use the owner's wrapping preference and omit the toolbar's local wrap action; left out, lines wrap
   * as code does here until the reader switches the block.
   */
  wrap?: boolean | undefined
  /** With toolbarLabels, let the reader close the block and hide the middle of a long one. Defaults to true. */
  foldable?: boolean | undefined
  /** With toolbarLabels, what the block is, shown before its language. */
  title?: ReactNode
  /** With toolbarLabels, whether the reader first meets the heading alone. */
  startsClosed?: boolean | undefined
  /** With toolbarLabels, what the copy action writes when the block shows only a part of it. */
  copyText?: string | undefined
}

/** Header banner for a block that has no owner toolbar: the language label and the copy action. */
function CodeBanner({ lang, copied, copyLabel, copiedLabel, onCopy }: {
  readonly lang: string | undefined
  readonly copied: boolean
  readonly copyLabel: string
  readonly copiedLabel: string
  readonly onCopy: () => void
}) {
  return (
    <div className={css.banner} data-code-block-banner>
      <div className={css.infostring} data-text-interaction-exclude="">{lang ?? ''}</div>
      <div className={css.action}>
        <button type="button" className={css.copyButton} onClick={onCopy}>
          {copied ? copiedLabel : copyLabel}
        </button>
      </div>
    </div>
  )
}

export function CodeBlock({
  code, lang, diff, streaming, className, contentRef, lineNumbers, showHeader = true, copyLabel, copiedLabel,
  toolbarLabels, wrap, foldable = true, title, startsClosed, copyText,
}: CodeBlockProps) {
  const trimmed = code.endsWith('\n') ? code.slice(0, -1) : code
  const diffRows = useMemo(() => ((diff ?? isDiffFenceLanguage(lang)) ? parseDiffFence(trimmed) : undefined),
    [trimmed, lang, diff])
  const total = useMemo(() => trimmed.split('\n').length, [trimmed])
  const rootRef = useRef<HTMLDivElement>(null)
  const look = useCodeLook()
  const { theme } = useCodeTheme()
  const hasNumbers = lineNumbers ?? (toolbarLabels !== undefined && look.lineNumbers)
  // Diff rows number their own lines, two files' worth in one block.
  const isNumbered = hasNumbers && diffRows === undefined
  // Diff rows join the same viewport gate as other code, so an off-screen fence
  // paints its row colors without tokenizing the body.
  const highlighting = useViewportHighlighting(rootRef, diffRows === undefined ? undefined : 'diff')
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  // Each file's old and new sides are tokenized separately; a growing fence
  // re-tokenizes per chunk because that grouping has no incremental path, and
  // diffs in a fence are short enough to accept it.
  const diffTokens = useMemo(
    () => (diffRows === undefined || !highlighting ? undefined : diffFenceTokens(diffRows, theme)),
    [diffRows, highlighting, theme, loaded],
  )
  const { copied, onCopy } = useClipboardCopy(trimmed)
  const [ownWrap, setOwnWrap] = useState<boolean>()
  const wrapped = wrap ?? ownWrap ?? look.wrap
  const toggleWrapped = useCallback((): void => { setOwnWrap(!wrapped) }, [wrapped])
  const canFold = toolbarLabels !== undefined && foldable
  const isStreaming = streaming === true
  const fold = useCodeFold(rootRef, trimmed, total, isStreaming || !canFold)
  const { body: codeBody, modes, hasLines } = useCodeBody({
    rootRef, text: trimmed, lang, streaming: isStreaming, canFold, labels: toolbarLabels,
  })
  const renderDiff = (rows: DiffRow[], start: number, end: number): ReactNode => (
    <DiffLines rows={rows.slice(start, end)} first={start} tokens={diffTokens}
      numberWidth={hasNumbers ? diffNumberWidth(rows) : undefined} />
  )
  const diffBody = diffRows === undefined || toolbarLabels === undefined
    ? undefined
    : foldedLines(fold, total, toolbarLabels, (start, end) => renderDiff(diffRows.rows, start, end))

  const style = isNumbered
    ? { '--dsl-code-block-line-number-width': `${Math.max(2, String(total).length)}ch` } as CSSProperties
    : undefined
  if (toolbarLabels !== undefined && showHeader) {
    return (
      <CodeFrame
        rootRef={rootRef} bodyRef={contentRef} style={style} hooks={{ 'data-line-numbers': isNumbered || undefined }}
        className={clsx('md-code-block', css.framed, isNumbered && css.numbered, className)}
        heading={<>{title}<CodeLanguage lang={lang} codeLabel={title === undefined ? toolbarLabels.codeLabel : ''} /></>}
        labels={toolbarLabels} copyLabel={copyLabel} copiedLabel={copiedLabel} copyText={copyText ?? trimmed} shownText={trimmed}
        // An owner-supplied `wrap` hides the toggle, so the frame only offers it when this block owns the state.
        wrapped={wrapped} onWrap={wrap === undefined && hasLines ? toggleWrapped : undefined}
        status={diffRows === undefined ? modes : undefined}
        lineCount={total} canClose={canFold} startsClosed={startsClosed}
      >
        {diffBody ?? codeBody}
      </CodeFrame>
    )
  }
  return (
    <div ref={rootRef} className={clsx(css.block, 'md-code-block', isNumbered && css.numbered, className)}
      data-line-numbers={isNumbered || undefined} style={style}>
      {/* These paired attributes are stable semantic hooks for owner styling and DOM tests. */}
      {showHeader && <div className={css.bannerWrap}>
        <CodeBanner lang={lang} copied={copied} copyLabel={copyLabel} copiedLabel={copiedLabel} onCopy={onCopy} />
      </div>}
      <div ref={contentRef} className={css.content} data-code-block-content>
        {diffRows === undefined ? codeBody : renderDiff(diffRows.rows, 0, total)}
      </div>
    </div>
  )
}
