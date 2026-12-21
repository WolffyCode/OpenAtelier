/** The small card that tells of one item of a tree (目录树规格 3.4, 显示简介), beside its row. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { useObserved } from '@openatelier/canvas/client/use-observed'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { FolderSize, GitState, ItemFacts, TreePlace } from '../../types.ts'
import { kindText, sizeText, timeText } from '../facts.ts'
import type { FilesTranslate } from '../menu.ts'
import { folderPathOf } from '../paths.ts'
import { gitWords } from '../row-looks.ts'
import css from './About.module.css'

/** The part of the Host's side that tells of an item. */
export interface ItemTeller {
  readonly describe: (place: TreePlace) => Promise<RemoteResult<ItemFacts>>
  readonly measure: (place: TreePlace, signal: AbortSignal) => AsyncIterable<FolderSize>
}

/** What the card is asked about. */
export interface AboutItem {
  /** The absolute path of the item. */
  readonly path: string
  /** How far down the tree its row is, in the tree's own pixels. */
  readonly top: number
}

const ICON_PX = 16
const CLOSE_PX = 12
/** The card keeps this far from the tree's edges. */
const EDGE = 8

/** A folder's size, which is counted once it is asked for. */
function Measured({ path, facts, onStart, t }: {
  readonly path: string
  readonly facts: Pick<ItemTeller, 'measure'>
  /** The button that was pressed goes. */
  readonly onStart: () => void
  readonly t: FilesTranslate
}): ReactNode {
  const [size, setSize] = useState<FolderSize>()
  const [hasFailed, setFailed] = useState(false)
  const counting = useRef<AbortController>(undefined)
  useEffect(() => () => { counting.current?.abort() }, [])
  const count = useCallback((): void => {
    const controller = new AbortController()
    counting.current = controller
    const listen = async (): Promise<void> => {
      let isWhole = false
      for await (const frame of facts.measure({ root: path, path: '' }, controller.signal)) {
        setSize(frame)
        isWhole = frame.isDone
      }
      if (!isWhole && !controller.signal.aborted) setFailed(true)
    }
    setFailed(false)
    setSize(undefined)
    onStart()
    listen().catch((error: unknown) => {
      if (controller.signal.aborted) return
      console.warn('files: the folder could not be counted', error)
      setFailed(true)
    })
  }, [facts, onStart, path])
  if (hasFailed) return <><span role="alert">{t('about.measureFailed')}</span> <button type="button" onClick={count}>{t('about.measureAgain')}</button></>
  if (size === undefined) return <button type="button" onClick={count}>{t('about.measure')}</button>
  return t(size.isDone ? 'about.folderSize' : 'about.measuring', { size: sizeText(size.bytes, t), count: size.files.toLocaleString('en-US') })
}

/** The facts in their order, each with what it is called. @param size - a folder's. */
function linesOf(
  path: string, told: ItemFacts, state: GitState | undefined, folderSize: ReactNode, t: FilesTranslate,
): readonly (readonly [string, ReactNode])[] {
  const { kind, size, target, isBroken, isReadOnly } = told
  const kinds = { folder: t('about.folder'), link: t('about.link'), other: t('about.other'), file: kindText(workspaceTitleOf(path), t) }
  const lines: (readonly [string, ReactNode])[] = [[t('about.kind'), kinds[kind]]]
  if (kind === 'folder') lines.push([t('about.sizeOf'), folderSize])
  else if (size !== undefined) lines.push([t('about.sizeOf'), sizeText(size, t)])
  lines.push([t('about.where'), folderPathOf(path)], [t('about.created'), timeText(told.createdMs)], [t('about.modified'), timeText(told.modifiedMs)])
  if (target !== undefined) lines.push([t('about.target'), isBroken === true ? t('about.broken', { target }) : target])
  if (state !== undefined) lines.push(['Git', gitWords(state, t)])
  if (isReadOnly === true) lines.push([t('about.access'), t('menu.readOnly')])
  return lines
}

/**
 * Draw the card. It goes when the keyboard or the pointer goes elsewhere.
 * @param props - the item, the Host's side, its Git state, and what puts the card away.
 * @returns the card.
 */
export function About({ item, facts, state, onClose, t }: {
  readonly item: AboutItem
  readonly facts: HostObservable<ItemTeller | undefined>
  readonly state: GitState | undefined
  /** @param isFromKeyboard - whether the keyboard goes back to the tree. */
  readonly onClose: (isFromKeyboard: boolean) => void
  readonly t: FilesTranslate
}): ReactNode {
  const card = useRef<HTMLDivElement>(null)
  const remote = useObserved(facts)
  const [told, setTold] = useState<ItemFacts | 'failed'>()
  const { path, top } = item
  const name = workspaceTitleOf(path) || path
  useEffect(() => {
    let isWanted = true
    setTold(undefined)
    remote?.describe({ root: path, path: '' }).then((result) => { if (isWanted) setTold(result.ok ? result.value : 'failed') }, (error: unknown) => {
      console.warn('files: the item could not be told of', error)
      if (isWanted) setTold('failed')
    })
    return () => { isWanted = false }
  }, [remote, path])
  useLayoutEffect(() => { card.current?.focus({ preventScroll: true }) }, [path])
  // Below its row where there is room, and as far down as the card fits else.
  useLayoutEffect(() => {
    const element = card.current
    const room = element?.offsetParent?.clientHeight
    if (element === null || room === undefined) return
    element.style.top = `${String(Math.max(EDGE, Math.min(top, room - element.offsetHeight - EDGE)))}px`
  })
  const takeKeyboard = useCallback((): void => { card.current?.focus({ preventScroll: true }) }, [])
  const isFolder = typeof told === 'object' && told.kind === 'folder'
  return (
    <div ref={card} className={css.card} role="dialog" aria-label={t('about.title', { name })} tabIndex={-1} data-oa-files-about
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(false) }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose(true)
      }}>
      <header>
        <FileTypeIcon {...isFolder ? { folder: name, isOpen: false } : { path: name }} size={ICON_PX} />
        <b>{name}</b>
        <button type="button" aria-label={t('about.close')} title={t('about.close')} onClick={() => { onClose(true) }}><Icon name="lucide/x" size={CLOSE_PX} /></button>
      </header>
      {told === 'failed' && <p role="alert">{t('about.failed')}</p>}
      {typeof told === 'object' && remote !== undefined && (
        <dl>
          {linesOf(path, told, state, <Measured path={path} facts={remote} onStart={takeKeyboard} t={t} />, t)
            .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
    </div>
  )
}
