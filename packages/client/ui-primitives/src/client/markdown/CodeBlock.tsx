import { Fragment, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode, Ref } from 'react'
import clsx from 'clsx'
import { foldedLines, useCodeFold } from '../code-fold.tsx'
import { CodeFrame, CodeLanguage, type CodeToolbarLabels } from '../CodeFrame.tsx'
import { useClipboardCopy } from '../use-clipboard-copy.ts'
import { CODE_THEME, CODE_THEME_NAME } from './code-theme.ts'
import { diffFenceTokens, isDiffFenceLanguage, parseDiffFence } from './diff-fence.ts'
import { DiffLines } from './diff-lines.tsx'
import {
  StreamingHighlightSession, grammarLoadCount, highlightToHtml, subscribeGrammarLoaded,
} from './highlight.ts'
import type { HighlightSpan, StreamingHighlightFrame } from './highlight.ts'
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
  /** Show a numbered gutter without adding numbers to copied source. Defaults to false. */
  lineNumbers?: boolean | undefined
  /** Show the language and copy header; false when the caller supplies a toolbar. Defaults to true. */
  showHeader?: boolean | undefined
  /** Copy-button idle label; the owner passes localized copy (this package is cordis-free, so copy arrives via props). */
  copyLabel: string
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string
  /** Enable the shared card toolbar and spacing; omit for custom toolbar layouts. */
  toolbarLabels?: CodeToolbarLabels | undefined
  /** With toolbarLabels, use the owner's wrapping preference and omit the toolbar's local wrap action. */
  wrap?: boolean | undefined
  /** With toolbarLabels, let the reader close the block and hide the middle of a long one. Defaults to true. */
  foldable?: boolean | undefined
  /** With toolbarLabels, what the block is, shown before its language. */
  title?: ReactNode
}

/**
 * The `pre` attributes shiki's HTML arm emits for the code theme, mirrored so
 * the streaming arm's tree is interchangeable with the settled swap
 * (`tests/streaming-code-block.client.spec.tsx` pins the two arms' parity).
 */
const SHIKI_PRE_PROPS = {
  className: `shiki ${CODE_THEME_NAME}`,
  style: { backgroundColor: CODE_THEME.bg, color: CODE_THEME.fg },
  tabIndex: 0,
} as const

/** Completed-line group size; React reconciles groups while the DOM remains line-for-line identical. */
const STREAMING_LINE_GROUP_SIZE = 32

const CODE_OPEN = '<code>'
const CODE_CLOSE = '</code>'

/** The highlighter's `pre` with the lines from `start` up to `end`; it puts each in one element, a newline between. */
function htmlLines(html: string, start: number, end: number): string {
  const from = html.indexOf(CODE_OPEN) + CODE_OPEN.length
  const to = html.lastIndexOf(CODE_CLOSE)
  const lines = html.slice(from, to).split('\n').slice(start, end)
  return `${html.slice(0, from)}${lines.join('\n')}${html.slice(to)}`
}

function renderLine(line: readonly HighlightSpan[], index: number): ReactNode {
  return (
    <Fragment key={index}>
      {index > 0 && '\n'}
      <span className="line">
        {line.map((span, spanIndex) => <span key={spanIndex} style={span.style}>{span.text}</span>)}
      </span>
    </Fragment>
  )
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
  code, lang, diff, streaming, className, contentRef, lineNumbers = false, showHeader = true, copyLabel, copiedLabel,
  toolbarLabels, wrap, foldable = true, title,
}: CodeBlockProps) {
  const trimmed = code.endsWith('\n') ? code.slice(0, -1) : code
  const diffRows = useMemo(() => ((diff ?? isDiffFenceLanguage(lang)) ? parseDiffFence(trimmed) : undefined),
    [trimmed, lang, diff])
  const sourceLines = useMemo(() => trimmed.split('\n'), [trimmed])
  const rootRef = useRef<HTMLDivElement>(null)
  // Diff rows join the same viewport gate as grammar-highlighted fences, so an
  // off-screen fence paints its row colors without tokenizing the body.
  const highlighting = useViewportHighlighting(rootRef, diffRows === undefined ? lang : 'diff')
  // Re-render when a lazy grammar finishes loading, so a fence that showed plain
  // text while its language's grammar imported picks up highlighting. The
  // snapshot value is opaque; only its change across renders drives the memo.
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  // Each file's old and new sides are tokenized separately; a growing fence
  // re-tokenizes per chunk because that grouping has no incremental path, and
  // diffs in a fence are short enough to accept it.
  const diffTokens = useMemo(
    () => (diffRows === undefined || !highlighting ? undefined : diffFenceTokens(diffRows)),
    [diffRows, highlighting, loaded],
  )
  // Streaming state lives in refs mutated inside the memo (the MarkdownText
  // streaming-cache pattern): the session's caches carry across chunks only
  // because the owner keys this instance stably while the fence grows.
  const sessionRef = useRef<StreamingHighlightSession | null>(null)
  const lineCacheRef = useRef<{
    code: string
    lang: string | undefined
    generation: number
    frame: StreamingHighlightFrame
    groups: ReactNode[]
    pending: ReactNode[]
    nextLine: number
    body: ReactNode
  } | null>(null)
  const settledRef = useRef(false)
  const streamedBody = useMemo(() => {
    // A diff fence draws its own rows; the session's single-language stream is unused.
    if (!highlighting || diffRows !== undefined) {
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = false
      return undefined
    }
    if (streaming !== true) {
      const previous = lineCacheRef.current
      if (previous !== null && previous.code === trimmed && previous.lang === lang) {
        settledRef.current = true
        return previous.body
      }
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = true
      return undefined
    }
    if (settledRef.current) {
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = false
    }
    sessionRef.current ??= new StreamingHighlightSession()
    const frame = sessionRef.current.updateFrame(trimmed, lang)
    if (frame === undefined) {
      lineCacheRef.current = null
      return undefined
    }
    const previous = lineCacheRef.current
    if (previous?.frame === frame && previous.code === trimmed && previous.lang === lang) {
      return previous.body
    }
    const sameGeneration = previous?.generation === frame.generation
    const groups = sameGeneration ? [...previous.groups] : []
    let pending = sameGeneration ? [...previous.pending] : []
    let nextLine = sameGeneration ? previous.nextLine : 0
    for (const line of frame.appended) {
      pending.push(renderLine(line, nextLine))
      nextLine += 1
      if (pending.length !== STREAMING_LINE_GROUP_SIZE) continue
      const start = nextLine - pending.length
      groups.push(<Fragment key={start}>{pending}</Fragment>)
      pending = []
    }
    const tail = frame.tail.map((line, index) => renderLine(line, nextLine + index))
    const tailGroup = <Fragment key={nextLine - pending.length}>{[...pending, ...tail]}</Fragment>
    const body = <pre {...SHIKI_PRE_PROPS}><code>{groups}{tailGroup}</code></pre>
    lineCacheRef.current = {
      code: trimmed, lang, generation: frame.generation, frame, groups, pending, nextLine, body,
    }
    return body
  }, [streaming, highlighting, diffRows, trimmed, lang, loaded])
  // A streamed fence keeps its tree when it settles; hiding the middle of a long one cuts it from the HTML instead.
  const html = useMemo(
    () => (diffRows === undefined && highlighting && streaming !== true ? highlightToHtml(trimmed, lang) : undefined),
    [diffRows, streaming, highlighting, trimmed, lang, loaded],
  )
  const { copied, onCopy } = useClipboardCopy(trimmed)
  const [localWrapped, setWrapped] = useState(true)
  const wrapped = wrap ?? localWrapped
  const toggleWrapped = useCallback((): void => { setWrapped(value => !value) }, [])
  const total = sourceLines.length
  const canFold = toolbarLabels !== undefined && foldable
  const fold = useCodeFold(rootRef, total, streaming === true || !canFold)

  const renderLines = (start: number, end: number): ReactNode => {
    if (diffRows !== undefined) return <DiffLines rows={diffRows.rows.slice(start, end)} first={start} tokens={diffTokens} />
    const isWhole = start === 0 && end === total
    if (isWhole && streamedBody !== undefined) return streamedBody
    if (html !== undefined) {
      // shiki's HTML output is a static span tree it generated from `code` (no
      // user HTML passes through), the sanctioned innerHTML consumption path per
      // shiki's own docs.
      return <div dangerouslySetInnerHTML={{ __html: isWhole ? html : htmlLines(html, start, end) }} />
    }
    if (!lineNumbers) return <pre className={css.plain}><code>{isWhole ? trimmed : sourceLines.slice(start, end).join('\n')}</code></pre>
    return (
      <pre className={css.plain}><code>{sourceLines.slice(start, end).map((line, index) => (
        <Fragment key={index}>{index > 0 && '\n'}<span className="line">{line}</span></Fragment>
      ))}</code></pre>
    )
  }

  const style = lineNumbers
    ? { '--dsl-code-block-line-number-width': `${Math.max(2, String(total).length)}ch` } as CSSProperties
    : undefined
  if (toolbarLabels !== undefined && showHeader) {
    return (
      <CodeFrame
        rootRef={rootRef} bodyRef={contentRef} style={style} hooks={{ 'data-line-numbers': lineNumbers || undefined }}
        className={clsx('md-code-block', css.framed, lineNumbers && css.numbered, className)}
        heading={<>{title}<CodeLanguage lang={lang} codeLabel={title === undefined ? toolbarLabels.codeLabel : ''} /></>}
        labels={toolbarLabels} copyLabel={copyLabel} copiedLabel={copiedLabel} copyText={trimmed}
        // An owner-supplied `wrap` hides the toggle, so the frame only offers it when this block owns the state.
        wrapped={wrapped} onWrap={wrap === undefined ? toggleWrapped : undefined}
        lineCount={total} canClose={canFold}
      >
        {foldedLines(fold, total, toolbarLabels, renderLines)}
      </CodeFrame>
    )
  }
  return (
    <div ref={rootRef} className={clsx(css.block, 'md-code-block', lineNumbers && css.numbered, className)}
      data-line-numbers={lineNumbers || undefined} style={style}>
      {/* These paired attributes are stable semantic hooks for owner styling and DOM tests. */}
      {showHeader && <div className={css.bannerWrap}>
        <CodeBanner lang={lang} copied={copied} copyLabel={copyLabel} copiedLabel={copiedLabel} onCopy={onCopy} />
      </div>}
      <div ref={contentRef} className={css.content} data-code-block-content>{renderLines(0, total)}</div>
    </div>
  )
}
