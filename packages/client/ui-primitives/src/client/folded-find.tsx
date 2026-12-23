/** Looking for words in text a block keeps off the page while it is folded. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** What is looked for in each part of the page, in lower case. */
const finds = new Map<Element, string>()
const listeners = new Set<() => void>()

/**
 * Look for words in the folded blocks of a part of the page. A block that has them puts its text on the page, still
 * hidden, before this returns, and opens at the browser's `beforematch` event on it.
 * @param root - the part of the page.
 * @param words - what to look for; empty ends the find.
 */
export function findInFolded(root: Element, words: string): void {
  const tell = (): void => { for (const listener of listeners) listener() }
  if (words === '') {
    finds.delete(root)
    tell()
    return
  }
  finds.set(root, words.toLowerCase())
  flushSync(tell)
}

/**
 * Tell a folded block whether a find looks for something in its text. What was found stays on the page once the block
 * is open, so that opening it moves nothing the find knows of.
 * @param block - the block.
 * @param text - all of its text.
 * @param isFolded - whether some of the text is hidden.
 * @returns whether to have the hidden text on the page.
 */
export function useFoundInFolded(block: RefObject<Element | null>, text: string, isFolded: boolean): boolean {
  const [isFound, setFound] = useState(false)
  useEffect(() => {
    if (!isFolded) return
    const look = (): void => {
      const [, words] = [...finds].find(([root]) => root.contains(block.current)) ?? []
      setFound(words !== undefined && text.toLowerCase().includes(words))
    }
    look()
    listeners.add(look)
    return () => { listeners.delete(look) }
  }, [block, isFolded, text])
  return isFound
}

/**
 * Text of a folded block that is on the page for a find.
 * @param props - the text, whether it is still hidden, and what opens the block.
 * @returns the text in a box that takes no room while it is hidden.
 */
export function FoundText({ isHidden, onFound, children }: {
  readonly isHidden: boolean
  readonly onFound: () => void
  readonly children: ReactNode
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (isHidden) ref.current?.setAttribute('hidden', 'until-found')
    else ref.current?.removeAttribute('hidden')
  }, [isHidden])
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    element.addEventListener('beforematch', onFound)
    return () => { element.removeEventListener('beforematch', onFound) }
  }, [onFound])
  return <div ref={ref}>{children}</div>
}
