/** What stands in place of a folder's items, or for a moment above them: reading, nothing there, or why it cannot be read. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { folderOf, nameOf } from '../model/paths.ts'
import type { PickerNotice } from '../model/picker.ts'
import type { PartProps } from './parts.tsx'
import { noticeText } from './words.ts'
import css from './picker.module.css'

/** A folder of this computer is there before anybody sees that it is read. */
const BARS_AFTER_MS = 120
const READING_AFTER_MS = 1000
const BUSY_AFTER_MS = 400
const NOTICE_MS = 2600
const BAR_WIDTHS = [46, 38, 52, 30, 44, 36, 50, 34] as const
const ICON_PX = 28

/** @param subject - what is waited for; undefined for nothing. @param after - how long. @returns true once it took that long. */
function useTakingLong(subject: string | undefined, after: number): boolean {
  const [late, setLate] = useState<string>()
  useEffect(() => {
    setLate(undefined)
    if (subject === undefined) return undefined
    const timer = setTimeout(() => { setLate(subject) }, after)
    return () => { clearTimeout(timer) }
  }, [subject, after])
  return subject !== undefined && late === subject
}

/**
 * Say what takes long: reading a folder, copying, moving.
 * @param props - the picker.
 * @returns a strip above the listing; nothing for what is quick.
 */
export function Progress({ state, t }: Pick<PartProps, 'state' | 't'>): ReactNode {
  const { listing, folder, busy } = state
  const reading = listing.status === 'loading' ? folder ?? '' : undefined
  const isReadingLong = useTakingLong(reading, READING_AFTER_MS)
  const isBusyLong = useTakingLong(busy, BUSY_AFTER_MS)
  if (busy !== undefined && isBusyLong) return <p className={css.progress} role="status">{t(`busy.${busy}`)}</p>
  if (!isReadingLong) return null
  return <p className={css.progress} role="status">{t('reading', { name: nameOf(folder ?? '') })}</p>
}

function Bars({ folder }: { readonly folder: string | undefined }): ReactNode {
  const isShown = useTakingLong(folder ?? '', BARS_AFTER_MS)
  if (!isShown) return null
  return <div className={css.bars} aria-hidden>{BAR_WIDTHS.map(width => <i key={width} style={{ width: `${String(width)}%` }} />)}</div>
}

function Failure({ picker, state, t }: PartProps): ReactNode {
  const { listing, folder, places } = state
  const failure = listing.failure ?? 'failed'
  const goHome = useCallback((): void => { picker.goTo('home') }, [picker])
  const isAtDisk = folder === undefined || folderOf(folder) === undefined
  return (
    <div className={css.message} role="alert">
      <Icon name={failure === 'no-permission' ? 'lucide/lock' : 'lucide/triangle-alert'} size={ICON_PX} />
      <b>{t(`list.${failure}`)}</b>
      <span>{t(`list.${failure}.why`)}</span>
      <div>
        {!isAtDisk && <Button variant="outline" size="sm" onClick={picker.goUp}>{t('list.goUp')}</Button>}
        {isAtDisk && places !== undefined && <Button variant="outline" size="sm" onClick={goHome}>{t('list.goHome')}</Button>}
        {failure !== 'not-found' && <Button variant="outline" size="sm" onClick={picker.reload}>{t('list.retry')}</Button>}
      </div>
    </div>
  )
}

/**
 * Draw what stands in place of the items.
 * @param props - the picker, and how the key that shows hidden files is written.
 * @returns nothing while there are items.
 */
export function InPlaceOfItems({ picker, state, t, hiddenKey }: PartProps & { readonly hiddenKey: string }): ReactNode {
  const { listing, rows, folder, naming } = state
  if (listing.status === 'failed') return <Failure picker={picker} state={state} t={t} />
  if (rows.length > 0 || naming !== undefined) return null
  if (listing.status !== 'complete') return <Bars folder={folder} />
  const why = listing.entries.length === 0 ? t('empty.why') : t('empty.onlyHidden', { key: hiddenKey })
  return <div className={css.message} role="status"><b>{t('empty')}</b><span>{why}</span></div>
}

/**
 * Say what a command came to, for a moment.
 * @param props - the picker.
 * @returns the words over the listing's foot.
 */
export function Notice({ picker, state, t }: PartProps): ReactNode {
  const { notice, filter } = state
  useEffect(() => {
    if (notice === undefined) return undefined
    const timer = setTimeout((said: PickerNotice) => { picker.dropNotice(said) }, NOTICE_MS, notice)
    return () => { clearTimeout(timer) }
  }, [picker, notice])
  if (notice === undefined) return null
  return <p className={css.notice} role="status" data-oa-picker-notice>{noticeText(notice, filter?.label ?? '', t)}</p>
}
