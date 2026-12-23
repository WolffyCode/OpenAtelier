/**
 * ⌘F in a conversation: a bar at the card's top right that marks every place the words stand in, goes from one to the
 * next, and reads the earlier history first so that nothing is missed.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  findInFolded, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconCloseOutlineRegular, IconSearchOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConversationTarget } from '../contract.ts'
import { centerMatch, findMatches, hasPlace, makeRoom, markMatches, revealMatch, startingMatch, type Match } from './find-matches.ts'
import css from './FindBar.module.css'

/** Least rest after the transcript changes before it is searched again; a running turn changes it all the time. */
const CHANGE_REST_MS = 150
/** The rest is at least this many times what the last search took, so that a long conversation stays usable. */
const REST_PER_SEARCH = 4
/** How long to wait for what folds a match away to open. */
const REVEAL_MS = 1000
/** Frames in which an opened block may still take its place. */
const SETTLE_FRAMES = 3
const TRANSCRIPT = '[data-chat-flow]'

/** What the bar needs of the plugin. */
export interface FindSeams {
  /** Take ⌘F of a tab. Returns the disposer. */
  readonly registerFind: (find: () => void) => () => void
  /** Read the whole history of a conversation; tells whether all of it is there. */
  readonly readHistory: (target: ConversationTarget, signal: AbortSignal) => Promise<boolean>
}

interface Found { readonly matches: readonly Match[]; readonly current: number }
const NOTHING: Found = { matches: [], current: 0 }

function isSamePlace(left: Match, right: Match): boolean {
  return left.startContainer === right.startContainer && left.startOffset === right.startOffset
}

/** Search again and stay at the match the reader is at, whatever came before it meanwhile. */
function searchedAgain(before: Found, matches: readonly Match[]): Found {
  const at = before.matches[before.current]
  const same = at === undefined ? -1 : matches.findIndex(match => isSamePlace(match, at))
  return { matches, current: same === -1 ? Math.max(0, Math.min(before.current, matches.length - 1)) : same }
}

type OpenProps = PropsLocale<'oaChat'> & Pick<FindSeams, 'readHistory'> & {
  readonly target: ConversationTarget
  /** Counts the presses of ⌘F; each takes the keyboard to the words again. */
  readonly asked: number
  readonly close: () => void
}

function OpenFindBar({ target, asked, close, readHistory, t }: OpenProps) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState(NOTHING)
  const [history, setHistory] = useState<'reading' | 'whole' | 'partial'>('reading')
  // Counts the reader's own moves: only those scroll, not what a running turn adds.
  const [moves, setMoves] = useState(0)
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const isAsking = query.trim() !== ''
  const current = found.matches[found.current]

  useLayoutEffect(() => { inputRef.current?.select() }, [asked])

  useLayoutEffect(() => {
    const body = barRef.current?.parentElement
    const transcript = body?.querySelector<HTMLElement>(TRANSCRIPT)
    if (body === null || body === undefined || transcript === null || transcript === undefined) return
    return makeRoom(transcript, body)
  }, [])

  useLayoutEffect(() => {
    const body = barRef.current?.parentElement
    return () => { if (body) findInFolded(body, '') }
  }, [])

  useEffect(() => {
    if (!isAsking) return
    const lifetime = new AbortController()
    void readHistory(target, lifetime.signal).then((isWhole) => {
      if (!lifetime.signal.aborted) setHistory(isWhole ? 'whole' : 'partial')
    })
    return () => {
      lifetime.abort()
      setHistory('reading')
    }
  }, [isAsking, readHistory, target])

  const latest = useRef(found)
  useEffect(() => { latest.current = found }, [found])
  // Whether what a search finds may come from the history. Once it is over, new words are what the conversation goes on to say.
  const arriving = useRef<'history' | 'last page' | 'over'>('history')
  const searchSoon = useRef<() => void>(undefined)

  useEffect(() => {
    const body = barRef.current?.parentElement
    const transcript = body?.querySelector(TRANSCRIPT)
    if (body === null || body === undefined || transcript === null || transcript === undefined) return
    let searchMs = 0
    const search = (): Match[] => {
      const start = performance.now()
      const matches = findMatches(transcript, query)
      searchMs = performance.now() - start
      return matches
    }
    const begin = (matches: readonly Match[]): void => {
      const { matches: before, current: at } = latest.current
      setFound({ matches, current: startingMatch(matches, before[at], transcript, body) })
      setMoves(count => count + 1)
    }
    begin(search())
    if (query.trim() === '') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const searchAgain = (): void => {
      timer = undefined
      const matches = search()
      // The first ones from the history are gone to like those found at once. The reader stays put for any other.
      if (arriving.current !== 'over' && latest.current.matches.length === 0 && matches.length > 0) begin(matches)
      else setFound(before => searchedAgain(before, matches))
      if (arriving.current === 'last page') arriving.current = 'over'
    }
    const rest = (): number => Math.max(CHANGE_REST_MS, searchMs * REST_PER_SEARCH)
    const observer = new MutationObserver(() => { timer ??= setTimeout(searchAgain, rest()) })
    observer.observe(transcript, { subtree: true, childList: true, characterData: true })
    searchSoon.current = () => {
      clearTimeout(timer)
      timer = setTimeout(searchAgain, rest())
    }
    // Typing took the place of the search the last page was waiting for.
    if (arriving.current === 'last page') searchSoon.current()
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      searchSoon.current = undefined
    }
  }, [query])

  useEffect(() => {
    arriving.current = history === 'reading' ? 'history' : 'last page'
    // By the time of this search the last page is drawn and its folded blocks are looked through.
    if (history !== 'reading') searchSoon.current?.()
  }, [history])

  useLayoutEffect(() => markMatches(found.matches, current), [found, current])

  useEffect(() => {
    const bar = barRef.current
    const body = bar?.parentElement
    if (current === undefined || bar === null || body === null || body === undefined) return
    revealMatch(current)
    const start = performance.now()
    let settled = 0
    const settle = (): void => {
      // Opening may draw the text anew, so the place is that of the match found last.
      const { matches, current: at } = latest.current
      const match = matches[at]
      if (match !== undefined && hasPlace(match)) {
        centerMatch(match, body, bar)
        settled += 1
      }
      if (settled < SETTLE_FRAMES && performance.now() - start < REVEAL_MS) frame = requestAnimationFrame(settle)
    }
    let frame = requestAnimationFrame(settle)
    return () => { cancelAnimationFrame(frame) }
    // Only the reader's own moves scroll, not a match found again in a changed transcript.
  }, [moves])

  const go = useCallback((by: 1 | -1) => {
    setFound(({ matches, current: at }) => ({ matches, current: matches.length === 0 ? 0 : (at + by + matches.length) % matches.length }))
    setMoves(count => count + 1)
  }, [])

  const look = (words: string): void => {
    const body = barRef.current?.parentElement
    // Folded code that has the words puts them on the page before it is searched.
    if (body) findInFolded(body, words.trim() === '' ? '' : words)
    setQuery(words)
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter' && event.target === inputRef.current) go(event.shiftKey ? -1 : 1)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const isNone = isAsking && found.matches.length === 0 && history !== 'reading'
  const count = (): string => {
    if (!isAsking) return ''
    if (found.matches.length > 0) return `${String(found.current + 1)} / ${String(found.matches.length)}`
    if (!isNone) return ''
    return t(history === 'whole' ? 'find.none' : 'find.partial')
  }
  const steps = [
    { by: -1, label: t('find.previous'), Icon: IconChevronUpOutlineRegular },
    { by: 1, label: t('find.next'), Icon: IconChevronDownOutlineRegular },
  ] as const
  return (
    <div ref={barRef} className={css.bar} role="search" data-oa-chat-find="" onKeyDown={onKeyDown}>
      <IconSearchOutlineRegular size={14} className={css.sign} />
      <input ref={inputRef} className={css.words} value={query} placeholder={t('find.placeholder')} aria-label={t('find.placeholder')}
        spellCheck={false} autoFocus onChange={(event) => { look(event.target.value) }} />
      <output className={css.count} data-none={isNone ? '' : undefined}>{count()}</output>
      {steps.map(({ by, label, Icon }) => (
        <Tooltip key={by} label={label}>
          <button type="button" className={css.step} aria-label={label} disabled={found.matches.length === 0} onClick={() => { go(by) }}>
            <Icon size={14} />
          </button>
        </Tooltip>
      ))}
      <Tooltip label={t('find.close')}>
        <button type="button" className={css.step} aria-label={t('find.close')} onClick={close}><IconCloseOutlineRegular size={14} /></button>
      </Tooltip>
    </div>
  )
}

/**
 * Hold a tab's ⌘F, and show the bar once it is pressed.
 * @param props - the conversation shown and the plugin's seams, each stable while the tab is.
 * @returns the bar while it is open.
 */
export function FindBar({ registerFind, ...rest }: Omit<OpenProps, 'asked' | 'close'> & FindSeams) {
  const [asked, setAsked] = useState(0)
  // Where the keyboard was, for when the bar closes.
  const before = useRef<Element | null>(null)
  useEffect(() => registerFind(() => {
    if (document.activeElement?.closest('[data-oa-chat-find]') == null) before.current = document.activeElement
    setAsked(count => count + 1)
  }), [registerFind])
  const close = useCallback(() => {
    setAsked(0)
    if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true })
  }, [])
  return asked === 0 ? null : <OpenFindBar {...rest} asked={asked} close={close} />
}
