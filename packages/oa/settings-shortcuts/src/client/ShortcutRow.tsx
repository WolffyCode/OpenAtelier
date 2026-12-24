/** One row of the shortcuts page: what the command does, and its keys, which a press on them changes. */
import { useEffect, useRef, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ShortcutRow, ShortcutsModel } from './shortcuts-model.ts'
import css from './ShortcutsPage.module.css'

interface RowProps {
  readonly row: ShortcutRow
  readonly model: ShortcutsModel
  readonly t: TranslateNS<'oaShortcuts'>
}

function Keycaps({ keys, t }: { readonly keys: readonly string[] } & Pick<RowProps, 't'>) {
  if (keys.length === 0) return <em>{t('unbound')}</em>
  return <>{keys.map((key, index) => <kbd key={index}>{key}</kbd>)}</>
}

/** The three answers to a combination another command has, beside the combination. */
function Clash({ row, keys, model, t }: RowProps & { readonly keys: readonly string[] }) {
  const take = useRef<HTMLButtonElement>(null)
  useEffect(() => { take.current?.focus() }, [])
  return <>
    <span className={css.answers}>
      <button ref={take} type="button" onClick={() => { model.take() }}>{t('clash.take')}</button>
      <button type="button" onClick={() => { model.record(row.id) }}>{t('clash.another')}</button>
      <button type="button" onClick={() => { model.cancel() }}>{t('cancel')}</button>
    </span>
    <span className={css.keys} data-recording="" data-live=""><Keycaps keys={keys} t={t} /></span>
  </>
}

/** The keys as a button; a frame of one width while they are being changed. */
function KeysButton({ row, model, t }: RowProps) {
  const { recording } = row
  const button = useRef<HTMLButtonElement>(null)
  const isRecording = recording !== undefined
  const wasRecording = useRef(false)
  useEffect(() => {
    // The answers to a clash go away with the keyboard on them: it comes back to the row's keys.
    const isLeftBehind = wasRecording.current && document.activeElement === document.body
    if (isRecording || isLeftBehind) button.current?.focus()
    wasRecording.current = isRecording
  }, [isRecording])
  const words = row.keys.length === 0 ? t('unbound') : row.keys.join(' ')
  return <Tooltip label={t('change')} disabled={isRecording}>
    <button ref={button} type="button" className={css.keys} aria-label={t('row.keys', { name: row.label, keys: words })}
      aria-pressed={isRecording} data-recording={isRecording ? '' : undefined} data-live={recording?.isLive === true ? '' : undefined}
      onClick={() => { model.record(row.id) }}>
      <Keycaps keys={recording?.keys ?? row.keys} t={t} />
    </button>
  </Tooltip>
}

function RowKeys(props: RowProps): ReactNode {
  const { row, t } = props
  if (row.isFixed) {
    return <span className={css.keys} data-fixed=""><Keycaps keys={row.keys} t={t} />{row.motion !== undefined && <em>{row.motion}</em>}</span>
  }
  if (row.recording?.hasClash === true) return <Clash {...props} keys={row.recording.keys} />
  return <KeysButton {...props} />
}

/** Draw a row.
 * @param props - the row, the model that takes what the user does, and the copy.
 * @returns the row.
 */
export function Row(props: RowProps) {
  const { row, model, t } = props
  const { note } = row
  const canRestore = row.isModified && row.recording === undefined
  const restoreWords = t('restore', { keys: row.defaultKeys.length === 0 ? t('unbound') : row.defaultKeys.join('') })
  return <li className={css.row} data-oa-shortcut={row.id} data-modified={row.isModified ? '' : undefined}
    data-recording={row.recording === undefined ? undefined : ''} data-asked-for={row.isAskedFor ? '' : undefined}>
    <div className={css.words}>
      <div>{row.label}</div>
      {note !== undefined && <p data-tone={note.tone} role="status">
        {note.text}
        {note.canRetry && <button type="button" onClick={() => { model.retry() }}>{t('save.retry')}</button>}
      </p>}
    </div>
    {canRestore && <Tooltip label={restoreWords}>
      <button type="button" className={css.restore} aria-label={restoreWords} onClick={() => { model.restore(row.id) }}>
        <Icon name="lucide/rotate-ccw" size={15} />
      </button>
    </Tooltip>}
    <RowKeys {...props} />
  </li>
}
