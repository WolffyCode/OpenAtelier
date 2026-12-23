/** Source lines in the one code theme, for whoever shows code: the code viewer, and frames that no viewer serves. */
import { Fragment, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { CODE_THEME, CODE_THEME_NAME } from './code-theme.ts'
import {
  StreamingHighlightSession, grammarLoadCount, highlightLines, highlightToHtml, subscribeGrammarLoaded,
  type HighlightSpan, type StreamingHighlightFrame,
} from './highlight.ts'
import { useViewportHighlighting } from './useViewportHighlighting.ts'
import css from './CodeLines.module.css'

/** A part of a text and how its lines are drawn. */
export interface CodeLinesProps {
  /** The whole text, so that a part of it keeps the colors it has in the whole. */
  text: string
  /** Grammar hint; an unknown one leaves the text plain. */
  lang: string | undefined
  /**
   * The text is still growing: only what was appended is tokenized, and completed lines keep their DOM. An unchanged
   * text also keeps that tree when it settles, so the caller must keep the component instance across growth.
   */
  streaming?: boolean | undefined
  /** First line to draw, from 0. */
  start: number
  /** The line after the last one to draw. */
  end: number
  /** The number before each line of the text; undefined shows none. */
  numbers?: readonly number[] | undefined
}

/**
 * Draw a part of a text, in colors once it is in sight.
 * @param props - see {@link CodeLinesProps}.
 * @returns the lines.
 */
export function CodeLines(props: CodeLinesProps): ReactNode {
  return props.numbers === undefined ? <SourceLines {...props} /> : <NumberedLines {...props} numbers={props.numbers} />
}

/**
 * The same lines without colors.
 * @param props.text - the whole text.
 * @param props.start - first line to draw, from 0.
 * @param props.end - the line after the last one to draw.
 * @param props.numbers - the number before each line of the text.
 * @returns the lines.
 */
export function PlainLines({ text, start, end, numbers }: Omit<CodeLinesProps, 'lang' | 'streaming'>): ReactNode {
  const lines = text.split('\n').slice(start, end)
  if (numbers !== undefined) {
    return lines.map((line, index) => <NumberedLine key={index} number={numbers[start + index]}>{line}</NumberedLine>)
  }
  return (
    <pre className={css.plain}><code>{lines.map((line, index) => (
      <Fragment key={index}>{index > 0 && '\n'}<span className="line">{line}</span></Fragment>
    ))}</code></pre>
  )
}

function NumberedLine({ number, children }: { number: number | undefined; children: ReactNode }): ReactNode {
  return (
    <div className={css.line}>
      <span className={css.gutter} aria-hidden>{number}</span>
      <span className={css.content}>{children}</span>
    </div>
  )
}

function NumberedLines({ text, lang, start, end, numbers }: CodeLinesProps & { numbers: readonly number[] }): ReactNode {
  const rootRef = useRef<HTMLDivElement>(null)
  const highlighting = useViewportHighlighting(rootRef, lang)
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  const highlighted = useMemo(() => highlighting ? highlightLines(text, lang) : undefined, [highlighting, text, lang, loaded])
  return (
    <div ref={rootRef}>
      {highlighted === undefined
        ? <PlainLines text={text} start={start} end={end} numbers={numbers} />
        : highlighted.slice(start, end).map((spans, index) => (
          <NumberedLine key={index} number={numbers[start + index]}>
            {spans.map((span, spanIndex) => <span key={spanIndex} style={span.style}>{span.text}</span>)}
          </NumberedLine>
        ))}
    </div>
  )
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

function SourceLines({ text, lang, streaming = false, start, end }: CodeLinesProps): ReactNode {
  const rootRef = useRef<HTMLDivElement>(null)
  const highlighting = useViewportHighlighting(rootRef, lang)
  // Re-render when a lazy grammar finishes loading, so a fence that showed plain
  // text while its language's grammar imported picks up highlighting. The
  // snapshot value is opaque; only its change across renders drives the memo.
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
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
    if (!highlighting) {
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = false
      return undefined
    }
    if (!streaming) {
      const previous = lineCacheRef.current
      if (previous !== null && previous.code === text && previous.lang === lang) {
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
    const frame = sessionRef.current.updateFrame(text, lang)
    if (frame === undefined) {
      lineCacheRef.current = null
      return undefined
    }
    const previous = lineCacheRef.current
    if (previous?.frame === frame && previous.code === text && previous.lang === lang) {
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
      code: text, lang, generation: frame.generation, frame, groups, pending, nextLine, body,
    }
    return body
  }, [streaming, highlighting, text, lang, loaded])
  // A streamed fence keeps its tree when it settles; hiding the middle of a long one cuts it from the HTML instead.
  const html = useMemo(
    () => (highlighting && !streaming ? highlightToHtml(text, lang) : undefined),
    [streaming, highlighting, text, lang, loaded],
  )
  const total = useMemo(() => text.split('\n').length, [text])
  const isWhole = start === 0 && end === total
  if (isWhole && streamedBody !== undefined) return <div ref={rootRef}>{streamedBody}</div>
  if (html === undefined) return <div ref={rootRef}><PlainLines text={text} start={start} end={end} /></div>
  // shiki's HTML output is a static span tree it generated from `text` (no
  // user HTML passes through), the sanctioned innerHTML consumption path per
  // shiki's own docs.
  return <div ref={rootRef} dangerouslySetInnerHTML={{ __html: isWhole ? html : htmlLines(html, start, end) }} />
}
