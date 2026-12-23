/** A tag, a place in a file, and what stands where something is still being written. */
import { useCallback, type ReactNode } from 'react'
import clsx from 'clsx'
import type { CardState } from './marks.tsx'
import css from './parts.module.css'

/**
 * Draw a tag.
 * @param props.state - its color.
 * @param props.children - one or two words.
 * @returns the tag.
 */
export function Tag({ state, children }: { state: CardState; children: ReactNode }): ReactNode {
  return <span className={clsx(css.tag, css[`${state}Tag`])}>{children}</span>
}

/**
 * Draw a place in a file, such as `tree.ts:41`; pressing it opens the file there.
 * @param props.path - the file.
 * @param props.line - the line.
 * @param props.onOpen - opens the file.
 * @returns the place.
 */
export function PlaceLink({ path, line, onOpen }: {
  path: string
  line?: number | undefined
  onOpen: (path: string, line?: number) => void
}): ReactNode {
  const open = useCallback(() => { onOpen(path, line) }, [line, onOpen, path])
  const name = path.split(/[/\\]/u).at(-1) ?? path
  return <button type="button" className={css.placeLink} title={path} onClick={open}>{line === undefined ? name : `${name}:${line}`}</button>
}

/** @returns three gray bars where text is still to come. */
export function Skeleton(): ReactNode {
  return <div className={css.skeleton} aria-hidden="true"><i /><i /><i /></div>
}
