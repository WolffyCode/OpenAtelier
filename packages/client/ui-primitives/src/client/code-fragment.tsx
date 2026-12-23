/**
 * Who draws the text inside a frame. An owner that knows the file editor's viewers supplies them; the frame hands the
 * chosen one the text and keeps the heading, the actions and the folding. Without an owner a frame colors code itself.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import clsx from 'clsx'
import { CODE_HIGHLIGHT_EXTENSIONS, languageForPath } from '@deepseek-ai/dsh-util-code-language'
import { CODE_MAX_LINES, MIN_HIDDEN_LINES, foldedLines, keepInPlace, useCodeFold } from './code-fold.tsx'
import type { CodeToolbarLabels } from './CodeFrame.tsx'
import { CodeLines, PlainLines } from './markdown/CodeLines.tsx'
import { grammarForHint } from './markdown/highlight.ts'
import css from './CodeFrame.module.css'

/** What a viewer is given to draw. */
export interface CodeFragmentInput {
  /** The file name the viewer was chosen by; a fence has one made from its language. */
  readonly name: string
  /** The whole text, so that a part of it keeps the colors it has in the whole. */
  readonly text: string
  /** The text is still growing. */
  readonly streaming: boolean
  /** First line to draw, from 0; a viewer that lays the text out itself draws all of it. */
  readonly start: number
  /** The line after the last one to draw. */
  readonly end: number
  /** The number before each line of the text; undefined shows none. */
  readonly numbers?: readonly number[] | undefined
}

/**
 * Draws a fragment with one viewer.
 * @param input - the text and the lines to draw.
 * @param plain - the same lines without colors, shown when the viewer is gone or throws.
 * @returns the drawn part.
 */
export type DrawCodeFragment = (input: CodeFragmentInput, plain: ReactNode) => ReactNode

/** The viewers of a file name. */
export interface CodeFragmentViews {
  /** Lays the whole text out, as Markdown is read; its frame can switch to the source. */
  readonly document?: DrawCodeFragment | undefined
  /** Draws one row per source line, so the frame can hide the middle; without it the lines are plain. */
  readonly lines?: DrawCodeFragment | undefined
}

/** Find the viewers of a file name; undefined when none shows fragments of such a file. */
export type SelectCodeFragment = (name: string) => CodeFragmentViews | undefined

const CodeFragmentContext = createContext<SelectCodeFragment | undefined>(undefined)

/**
 * Let the frames below draw with the viewers an owner selects.
 * @param props.select - the owner's selector; a new one redraws the frames.
 * @param props.children - the tree it serves.
 * @returns the provider.
 */
export function CodeFragmentProvider({ select, children }: { select: SelectCodeFragment; children: ReactNode }): ReactNode {
  return <CodeFragmentContext value={select}>{children}</CodeFragmentContext>
}

/** A suffix for each grammar, the first of the shared table. */
const SUFFIX_OF_GRAMMAR = new Map<string, string>()
for (const suffix of CODE_HIGHLIGHT_EXTENSIONS) {
  const grammar = grammarForHint(languageForPath(`x.${suffix}`))
  if (grammar !== undefined && !SUFFIX_OF_GRAMMAR.has(grammar)) SUFFIX_OF_GRAMMAR.set(grammar, suffix)
}

/**
 * A file name that selects the viewers of a language. A word that is itself a suffix is kept, so a viewer registered
 * for a suffix of its own is found by a fence of that name.
 * @param lang - the language word.
 * @returns the name.
 */
export function fileNameOfLanguage(lang: string): string {
  const word = lang.toLowerCase()
  const grammar = grammarForHint(word)
  const isSuffix = grammar === undefined || CODE_HIGHLIGHT_EXTENSIONS.includes(word)
  return `fragment.${isSuffix ? word : SUFFIX_OF_GRAMMAR.get(grammar) ?? word}`
}

const drawsNothing: CodeFragmentViews = {}

/** The first of the names that has viewers, with them. */
function chooseViews(select: SelectCodeFragment, names: readonly string[]): { name: string; views: CodeFragmentViews } {
  for (const name of names) {
    const views = select(name)
    if (views !== undefined) return { name, views }
  }
  return { name: names[0] ?? '', views: drawsNothing }
}

/** The body of a frame, and what it adds to the heading. */
export interface CodeBody {
  readonly body: ReactNode
  /** The switch between the laid-out text and its source; undefined for code. */
  readonly modes: ReactNode
  /** Whether source lines are shown, which can wrap. */
  readonly hasLines: boolean
}

/** The text of a frame and what is known of it. */
interface CodeBodyInput {
  readonly rootRef: RefObject<Element | null>
  readonly text: string
  readonly lang: string | undefined
  /** The file's own name, tried before one made from the language. */
  readonly path?: string | undefined
  readonly streaming: boolean
  readonly numbers?: readonly number[] | undefined
  /** Whether the middle of a long text is hidden. */
  readonly canFold: boolean
  readonly labels: CodeToolbarLabels | undefined
}

/**
 * Draw a frame's text with the viewer its owner has for it, long ones folded.
 * @param input - the text and what is known of it.
 * @returns the body and the heading's switch.
 */
export function useCodeBody({ rootRef, text, lang, path, streaming, numbers, canFold, labels }: CodeBodyInput): CodeBody {
  const select = useContext(CodeFragmentContext)
  const [isSource, setSource] = useState(false)
  const [isWhole, setWhole] = useState(streaming)
  const total = text.split('\n').length
  const fold = useCodeFold(rootRef, total, streaming || !canFold)
  const toggleWhole = useCallback(() => {
    keepInPlace(rootRef.current, isWhole ? 'bottom' : 'top', () => { setWhole(!isWhole) })
  }, [isWhole, rootRef])
  useEffect(() => {
    const root = rootRef.current
    if (root === null) return
    // A find goes to words that may stand below the cut, and scrolls to them as soon as this returns.
    const uncover = (): void => { flushSync(() => { setWhole(true) }) }
    root.addEventListener('beforematch', uncover)
    return () => { root.removeEventListener('beforematch', uncover) }
  }, [rootRef])
  const showReading = useCallback(() => { setSource(false) }, [])
  const showSource = useCallback(() => { setSource(true) }, [])

  const names = [...path === undefined ? [] : [path], ...lang === undefined ? [] : [fileNameOfLanguage(lang)]]
  const chosen = select === undefined ? undefined : chooseViews(select, names)
  const drawLines = (start: number, end: number): ReactNode => {
    if (chosen === undefined) return <CodeLines text={text} lang={lang} streaming={streaming} start={start} end={end} numbers={numbers} />
    const plain = <PlainLines text={text} start={start} end={end} numbers={numbers} />
    return chosen.views.lines?.({ name: chosen.name, text, streaming, start, end, numbers }, plain) ?? plain
  }
  const lines = labels === undefined ? drawLines(0, total) : foldedLines(fold, total, labels, drawLines)
  const drawDocument = chosen?.views.document
  if (chosen === undefined || drawDocument === undefined || labels === undefined) return { body: lines, modes: undefined, hasLines: true }

  const modes = (
    <span className={css.modes}>
      <button type="button" aria-pressed={!isSource} onClick={showReading}>{labels.previewLabel}</button>
      <button type="button" aria-pressed={isSource} onClick={showSource}>{labels.sourceLabel}</button>
    </span>
  )
  if (isSource) return { body: lines, modes, hasLines: true }
  const isLong = canFold && !streaming && total >= CODE_MAX_LINES + MIN_HIDDEN_LINES
  const reading = (
    <>
      <div className={clsx(css.reading, isLong && !isWhole && css.clamped)}>
        {drawDocument({ name: chosen.name, text, streaming, start: 0, end: total }, <PlainLines text={text} start={0} end={total} />)}
      </div>
      {isLong && (
        <button type="button" className={css.rest} aria-expanded={isWhole} onClick={toggleWhole}>
          {isWhole ? labels.collapseRestLabel : labels.expandAllLabel}
        </button>
      )}
    </>
  )
  return { body: reading, modes, hasLines: false }
}
