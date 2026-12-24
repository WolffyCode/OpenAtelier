/** The one frame around code, files, diffs, command output and JSON: a heading, its actions, and a body that closes. */
import { useCallback, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconCopyOutlineRegular,
  IconNowrapFillRegular, IconWrapFillRegular,
} from './icons/index.tsx'
import { Tooltip } from './Tooltip.tsx'
import { keepInPlace } from './code-fold.tsx'
import { useCodeTheme, type DrawnCodeTheme } from './code-look.tsx'
import { FoundText, useFoundInFolded } from './folded-find.tsx'
import { supportsHighlighting } from './markdown/highlight.ts'
import { useClipboardCopy } from './use-clipboard-copy.ts'
import css from './CodeFrame.module.css'

/** Localized words of the frame, apart from the copy action's. */
export interface CodeToolbarLabels {
  /** Title for an absent or unsupported language. */
  codeLabel: string
  /** Action that enables wrapping. */
  wrapLabel: string
  /** Action that preserves source columns with horizontal scrolling. */
  unwrapLabel: string
  /** Action that closes the body, leaving the heading. */
  closeLabel: string
  /** Action that opens the body again. */
  openLabel: string
  /** How long the closed body is. */
  linesLabel: (count: number) => string
  /** Opens the hidden middle of a long body. */
  expandRestLabel: (hidden: number) => string
  /** Hides the middle of a long body again. */
  collapseRestLabel: string
  /** Shows the whole of a long laid-out text. */
  expandAllLabel: string
  /** Shows a text laid out, as Markdown is read. */
  previewLabel: string
  /** Shows the source of a laid-out text. */
  sourceLabel: string
}

/** The keys of the shared dictionary the frame's words come from. */
type CodeToolbarKey = 'codeBlock.title' | 'codeBlock.wrap' | 'codeBlock.unwrap' | 'codeBlock.lines' | 'codeBlock.expandRest'
  | 'codeBlock.expandAll' | 'codeBlock.preview' | 'codeBlock.source' | 'collapse' | 'expand'

/** A locale seat that carries the shared dictionary, as every owner's does. */
export type CodeToolbarTranslate = (key: CodeToolbarKey, params?: Record<string, string | number>) => string

/**
 * The frame's words in the owner's language.
 * @param t - the owner's locale seat.
 * @returns the words.
 */
export function codeToolbarLabels(t: CodeToolbarTranslate): CodeToolbarLabels {
  return {
    codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
    closeLabel: t('collapse'), openLabel: t('expand'), linesLabel: count => t('codeBlock.lines', { count }),
    expandRestLabel: count => t('codeBlock.expandRest', { count }), collapseRestLabel: t('collapse'),
    expandAllLabel: t('codeBlock.expandAll'), previewLabel: t('codeBlock.preview'), sourceLabel: t('codeBlock.source'),
  }
}

/**
 * The heading of a language: its name, or the localized word for code when it has no colors.
 * @param props.lang - language hint.
 * @param props.codeLabel - the word for code.
 * @returns the name.
 */
export function CodeLanguage({ lang, codeLabel }: { lang: string | undefined; codeLabel: string }): ReactNode {
  return <span className={css.language}>{supportsHighlighting(lang) ? lang : codeLabel}</span>
}

/** One icon action of the frame's heading; an unavailable one stays focusable, so its tooltip can say why. */
export function CodeAction({ label, name = label, pressed, unavailable, onClick, children }: {
  label: string
  name?: string
  pressed?: boolean
  unavailable?: boolean
  onClick: () => void
  children: ReactNode
}): ReactNode {
  return (
    <Tooltip label={label} side="top" portal>
      <button type="button" className={css.action} aria-label={name} aria-pressed={pressed}
        aria-disabled={unavailable} onClick={unavailable ? undefined : onClick}>{children}</button>
    </Tooltip>
  )
}

/** What a kind of block puts in the frame. */
export interface CodeFrameProps {
  /** Left of the heading: the language, the file or the command. */
  heading: ReactNode
  /** Right of the heading, before the shared actions; hidden while the body is closed. */
  status?: ReactNode
  /** Right of the heading, still shown while the body is closed. */
  badge?: ReactNode
  labels: CodeToolbarLabels
  copyLabel: string
  copiedLabel: string
  /** What the copy action writes; undefined leaves the action out. */
  copyText?: string | undefined
  /** The body as it reads, for a find to look through while it is closed; absent, what is copied. */
  shownText?: string | undefined
  wrapped: boolean
  /** Undefined when the owner decides on wrapping. */
  onWrap?: (() => void) | undefined
  /** How long the body is, named while it is closed. */
  lineCount: number
  /** Whether the body can be closed; a file's own card shows it for good. */
  canClose?: boolean | undefined
  /** Whether the reader first meets the heading alone. */
  startsClosed?: boolean | undefined
  /** Undefined or null when there is nothing under the heading. */
  children?: ReactNode
  className?: string | undefined
  style?: CSSProperties | undefined
  rootRef: RefObject<HTMLDivElement | null>
  bodyRef?: Ref<HTMLDivElement> | undefined
  /** Stable hooks naming the kind of block for owners' styles and tests. */
  hooks?: Readonly<Record<`data-${string}`, string | boolean | undefined>> | undefined
}

/**
 * The variables a code surface takes its background and plain text color from.
 * @param theme - the theme code is drawn in there.
 * @returns the style of the surface's root.
 */
export function codeSurfaceStyle({ background, foreground }: DrawnCodeTheme): CSSProperties {
  return { '--dsl-code-theme-background': background, '--dsl-code-theme-foreground': foreground } as CSSProperties
}

/**
 * Frame a block of code. A body the reader closes stays closed, and the heading stays where it is on screen.
 * @param props - see {@link CodeFrameProps}.
 * @returns the framed block.
 */
export function CodeFrame({
  heading, status, badge, labels, copyLabel, copiedLabel, copyText, shownText = copyText, wrapped, onWrap, lineCount,
  canClose = true, startsClosed = false, children, className, style, rootRef, bodyRef, hooks,
}: CodeFrameProps): ReactNode {
  const [isClosed, setClosed] = useState(startsClosed)
  const theme = useCodeTheme()
  const { copied, onCopy } = useClipboardCopy(copyText ?? '')
  const hasBody = children !== undefined && children !== null
  const isShut = hasBody && isClosed
  const isFound = useFoundInFolded(rootRef, shownText ?? '', isShut)
  const open = useCallback(() => { setClosed(false) }, [])
  const toggle = useCallback(() => {
    keepInPlace(rootRef.current?.firstElementChild ?? null, 'top', () => { setClosed(value => !value) })
  }, [rootRef])
  // The whole heading of a closed block opens it, except the controls and links in it.
  const openFromHeading = (event: MouseEvent): void => {
    const isControl = event.target instanceof Element && event.target.closest('button, a') !== null
    if (!isControl) toggle()
  }
  const body = hasBody && <div ref={bodyRef} className={css.body} data-code-block-content>{children}</div>
  return (
    <div ref={rootRef} className={clsx(css.card, className)} style={{ ...codeSurfaceStyle(theme), ...style }}
      {...hooks} data-code-wrap={wrapped} data-code-closed={isShut || undefined}>
      <div className={css.header} data-code-block-banner onClick={isShut ? openFromHeading : undefined}>
        <div className={css.heading}>{heading}</div>
        {isShut && <span className={css.lines}>{labels.linesLabel(lineCount)}</span>}
        <div className={css.actions}>
          {!isShut && status}
          {badge}
          {!isShut && hasBody && onWrap !== undefined && (
            <CodeAction label={wrapped ? labels.unwrapLabel : labels.wrapLabel} name={labels.wrapLabel} pressed={wrapped} onClick={onWrap}>
              {wrapped ? <IconNowrapFillRegular size={14} /> : <IconWrapFillRegular size={14} />}
            </CodeAction>
          )}
          {!isShut && copyText !== undefined && (
            <CodeAction label={copied ? copiedLabel : copyLabel} onClick={onCopy}>
              {copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
            </CodeAction>
          )}
          {hasBody && canClose && (
            <CodeAction label={isShut ? labels.openLabel : labels.closeLabel} onClick={toggle}>
              {isShut ? <IconChevronDownOutlineRegular size={14} /> : <IconChevronUpOutlineRegular size={14} />}
            </CodeAction>
          )}
        </div>
      </div>
      {isFound ? <FoundText isHidden={isShut} onFound={open}>{body}</FoundText> : !isShut && body}
    </div>
  )
}
