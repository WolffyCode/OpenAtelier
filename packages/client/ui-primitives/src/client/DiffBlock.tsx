import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import clsx from 'clsx'
import { structuredPatch } from 'diff'
import { CODE_MAX_LINES, foldedLines, useCodeFold } from './code-fold.tsx'
import { CodeFrame, CodeLanguage, codeSurfaceStyle, type CodeToolbarLabels } from './CodeFrame.tsx'
import { languageForPath } from './code-highlighting.ts'
import { useCodeLook, useCodeTheme } from './code-look.tsx'
import { diffFenceTokens, numberedRow, type DiffFence, type DiffRow } from './markdown/diff-fence.ts'
import { DiffLines, diffNumberWidth } from './markdown/diff-lines.tsx'
import { grammarLoadCount, subscribeGrammarLoaded } from './markdown/highlight.ts'
import { useViewportHighlighting } from './markdown/useViewportHighlighting.ts'
import css from './DiffBlock.module.css'

/**
 * One file change in the form {@link DiffBlock} renders. It is declared here
 * so this primitive stays independent of the tool contract.
 */
export interface DiffHunk {
  /** The changed file's path, drawn verbatim as the hunk's header (the tool's model-facing path). */
  path: string
  /** Prior content including context, or `null` when no prior content is available. */
  oldText: string | null
  /** Content after the change, including any shared context. */
  newText: string
  /** The lines of the file the two texts start at, from 1; without them only a file without prior content is numbered. */
  starts?: { readonly old: number; readonly new: number } | undefined
}

export interface DiffBlockProps {
  /** One entry per applied hunk, in file order; empty renders nothing. */
  diffs: DiffHunk[]
  /** Localized chrome supplied by the owning render site. */
  labels: DiffBlockLabels
  /** Height cap in body lines before the middle collapses (default {@link CODE_MAX_LINES}). */
  maxLines?: number | undefined
  /** The changed lines alone, wrapped, for a narrow place that names the file itself; several files keep their headers. */
  compact?: boolean | undefined
  /** Extra class merged onto the wrapper (callers position; this component draws). */
  className?: string | undefined
}

/** Localized chrome for {@link DiffBlock}. */
export interface DiffBlockLabels extends CodeToolbarLabels {
  copy: string
  copied: string
}

/** A text that is all there is of its file. */
const WHOLE_FILE = { old: 1, new: 1 } as const

/** Stands between two parts of a file that are not next to each other. */
const GAP = '⋯'

/** Bound synchronous edit-graph search; one replacement consumes two edits. */
const MAX_DIFF_EDIT_LENGTH = 256

/** Changed lines of a fragment with their context, numbered from the fragment's own first line. */
export interface FragmentHunk {
  readonly oldStart: number
  readonly oldLines: number
  readonly newStart: number
  readonly newLines: number
  /** Each with its `+`, `-` or blank. */
  readonly lines: string[]
}

/**
 * Derive exact local patches or a whole-fragment replacement when search exceeds the limit.
 * @param diff - the fragment before and after.
 * @returns its changes in order.
 */
export function fragmentHunks(diff: Pick<DiffHunk, 'oldText' | 'newText'>): FragmentHunk[] {
  const oldLines = contentLines(diff.oldText ?? '')
  const newLines = contentLines(diff.newText)
  const normalize = (lines: string[]): string => lines.map(line => `${line}\n`).join('')
  return structuredPatch('', '', normalize(oldLines), normalize(newLines),
    undefined, undefined, { context: 3, maxEditLength: MAX_DIFF_EDIT_LENGTH })?.hunks
    ?? [{
      oldStart: 1, oldLines: oldLines.length, newStart: 1, newLines: newLines.length,
      lines: [...oldLines.map(line => `-${line}`), ...newLines.map(line => `+${line}`)],
    }]
}

/**
 * Count displayed additions and deletions. Exact patches exclude shared context;
 * comparisons exceeding the edit limit count both complete fragments as replaced.
 * Text follows {@link contentLines}'s terminator rule.
 * @param diffs - the hunks to count.
 * @returns the +/- totals for tool summaries.
 */
export function diffTotals(diffs: DiffHunk[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const diff of diffs) {
    for (const hunk of fragmentHunks(diff)) {
      for (const line of hunk.lines) {
        if (line.startsWith('+')) added++
        if (line.startsWith('-')) removed++
      }
    }
  }
  return { added, removed }
}

/**
 * Flatten local patches into the rows and languages a unified diff has.
 * A path row opens each new file. A {@link GAP} separates consecutive same-file
 * fragments and distant patches within a fragment.
 * @param diffs - the hunks to render.
 * @param hasPaths - whether to name the files.
 * @returns the rows, with every row's text as it is copied.
 */
function diffRows(diffs: DiffHunk[], hasPaths: boolean): DiffFence {
  const rows: DiffRow[] = []
  const languages = new Map<number, string>()
  const pushGap = (file: number): void => { rows.push({ kind: 'meta', marker: '', body: '', raw: GAP, file }) }
  let file = -1
  let previousPath: string | undefined
  for (const diff of diffs) {
    if (diff.path === previousPath) {
      pushGap(file)
    } else {
      file += 1
      const language = languageForPath(diff.path)
      if (language !== undefined) languages.set(file, language)
      if (hasPaths) rows.push({ kind: 'path', marker: '', body: '', raw: diff.path, file })
    }
    previousPath = diff.path
    const starts = diff.starts ?? (diff.oldText === null ? WHOLE_FILE : undefined)
    for (const [index, hunk] of fragmentHunks(diff).entries()) {
      if (index > 0) pushGap(file)
      const next = starts === undefined
        ? undefined
        : { old: starts.old + hunk.oldStart - 1, new: starts.new + hunk.newStart - 1 }
      for (const line of hunk.lines) rows.push(numberedRow(contentRow(line, file), next))
    }
  }
  return { rows, languages }
}

/** One added, removed or shared line of a patch. */
function contentRow(line: string, file: number): DiffRow {
  const marker = line.slice(0, 1)
  const body = line.slice(1)
  const raw = `${marker} ${body}`
  if (marker === '-') return { kind: 'del', marker, body, raw, file }
  if (marker === '+') return { kind: 'add', marker, body, raw, file }
  return { kind: 'context', marker, body, raw, file }
}

/**
 * Split a side's text into its content lines. Empty text is zero lines (a full
 * deletion's `newText` or a create's absent `oldText` side draws nothing), and a
 * single trailing newline is a line terminator rather than an extra empty line —
 * the same terminator rule TerminalBlock applies to command output. An interior
 * blank line (a genuine `\n\n`) survives.
 * @param text - the removed or added side's text.
 * @returns the content lines, without the terminating newline.
 */
function contentLines(text: string): string[] {
  if (text === '') return []
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return body.split('\n')
}

/**
 * Render a file mutation as an inline diff surface.
 * @param props - see {@link DiffBlockProps}.
 * @returns the diff block element.
 */
export function DiffBlock({ diffs, labels, maxLines = CODE_MAX_LINES, compact = false, className }: DiffBlockProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const diff = useMemo(() => {
    const isOneFile = diffs.every(entry => entry.path === diffs[0]?.path)
    return diffRows(diffs, !compact || !isOneFile)
  }, [diffs, compact])
  const { rows } = diff
  const highlighting = useViewportHighlighting(rootRef, 'diff')
  const look = useCodeLook()
  const theme = useCodeTheme()
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  const tokens = useMemo(() => highlighting ? diffFenceTokens(diff, theme.theme) : undefined, [diff, highlighting, theme, loaded])
  const [ownWrap, setOwnWrap] = useState<boolean>()
  const wrapped = ownWrap ?? look.wrap
  const onWrap = useCallback(() => { setOwnWrap(!wrapped) }, [wrapped])
  const text = useMemo(() => rows.map(row => row.raw).join('\n'), [rows])
  const fold = useCodeFold(rootRef, text, rows.length, false, maxLines)
  const [firstLanguage] = diff.languages.values()
  const isOneLanguage = diffs.every(entry => languageForPath(entry.path) === firstLanguage)

  if (rows.length === 0) return null

  const numberWidth = look.lineNumbers && !compact ? diffNumberWidth(rows) : undefined
  const lines = foldedLines(fold, rows.length, labels,
    (start, end) => <DiffLines rows={rows.slice(start, end)} first={start} tokens={tokens} numberWidth={numberWidth} />)
  if (compact) {
    return <div ref={rootRef} className={clsx(css.compact, className)} style={codeSurfaceStyle(theme)} data-diff="" data-code-wrap>{lines}</div>
  }
  return (
    <CodeFrame
      rootRef={rootRef} className={className} hooks={{ 'data-diff': '' }}
      heading={<CodeLanguage lang={isOneLanguage ? firstLanguage : undefined} codeLabel={labels.codeLabel} />}
      labels={labels} copyLabel={labels.copy} copiedLabel={labels.copied} copyText={text}
      wrapped={wrapped} onWrap={onWrap} lineCount={rows.length}
    >
      {lines}
    </CodeFrame>
  )
}
