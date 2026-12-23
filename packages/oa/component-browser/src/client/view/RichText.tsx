/** A sentence of the dictionary with something drawn in its places: `{name}` for a value, `[words]` for a link. */
import { Fragment, useCallback, type KeyboardEvent, type ReactNode } from 'react'
import css from './LoadFailure.module.css'

const PLACES = /(\{\w+\})/u
const LINKS = /(\[[^\]]*\])/u

/** What each `{name}` of a sentence stands for. */
export type RichTextValues = Readonly<Record<string, ReactNode>>

function fill(text: string, values: RichTextValues): ReactNode {
  return text.split(PLACES).map((piece, index) => {
    const isPlace = PLACES.test(piece)
    return <Fragment key={index}>{isPlace ? values[piece.slice(1, -1)] : piece}</Fragment>
  })
}

/** What {@link InlineLink} draws. */
export interface InlineLinkProps {
  readonly className?: string | undefined
  readonly onPress: () => void
  readonly children: ReactNode
}

/**
 * Words of a sentence that do something. Not a `button`, which would not break over two lines.
 * @param props - the words and what they do.
 * @returns the link.
 */
export function InlineLink({ className, onPress, children }: InlineLinkProps): ReactNode {
  const pressByKey = useCallback((event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onPress()
  }, [onPress])
  return <span role='button' tabIndex={0} className={className ?? css.link} onClick={onPress} onKeyDown={pressByKey}>{children}</span>
}

/** What {@link RichText} draws. */
export interface RichTextProps {
  /** The sentence as the dictionary has it. */
  readonly text: string
  readonly values: RichTextValues
  /** What its link does. */
  readonly onLink?: () => void
}

const LEADS_NOWHERE = (): void => {}

/**
 * Draw a sentence. Its values are drawn as they are and never read for places or links.
 * @param props - the sentence and what goes into it.
 * @returns the sentence.
 */
export function RichText({ text, values, onLink = LEADS_NOWHERE }: RichTextProps): ReactNode {
  return text.split(LINKS).map((piece, index) => {
    const isLink = LINKS.test(piece)
    if (!isLink) return <Fragment key={index}>{fill(piece, values)}</Fragment>
    return <InlineLink key={index} onPress={onLink}>{fill(piece.slice(1, -1), values)}</InlineLink>
  })
}
