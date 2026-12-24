/** One row of the shortcuts page: what the command does, and its keys, which a press on them changes. */
import { useEffect, useRef, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsRow, SettingsTextButton } from '@openatelier/settings/client/parts'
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
function Clash({ keys, model, t }: Omit<RowProps, 'row'> & { readonly keys: readonly string[] }) {
  const take = useRef<HTMLButtonElement>(null)
  useEffect(() => { take.current?.focus() }, [])
  return <>
    <span className={css.answers}>
      <SettingsTextButton ref={take} onClick={model.take}>{t('clash.take')}</SettingsTextButton>
      <SettingsTextButton onClick={model.recordAgain}>{t('clash.another')}</SettingsTextButton>
      <SettingsTextButton onClick={model.cancel}>{t('cancel')}</SettingsTextButton>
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

function stateOf(row: ShortcutRow): 'active' | 'asked' | undefined {
  if (row.recording !== undefined) return 'active'
  return row.isAskedFor ? 'asked' : undefined
}

function RowKeys(props: RowProps): ReactNode {
  const { row, model, t } = props
  if (row.isFixed) {
    return <span className={css.keys} data-fixed=""><Keycaps keys={row.keys} t={t} />{row.motion !== undefined && <em>{row.motion}</em>}</span>
  }
  if (row.recording?.hasClash === true) return <Clash keys={row.recording.keys} model={model} t={t} />
  return <KeysButton {...props} />
}

/** Draw a row.
 * @param props - the row, the model that takes what the user does, and the copy.
 * @returns the row.
 */
export function Row(props: RowProps) {
  const { row, model, t } = props
  const { note, recording } = row
  const isRecording = recording !== undefined
  const restore = {
    label: t('restore', { keys: row.defaultKeys.length === 0 ? t('unbound') : row.defaultKeys.join('') }),
    run: () => { model.restore(row.id) },
  }
  const retry = note?.canRetry === true
    ? <SettingsTextButton onClick={model.retry}>{t('save.retry')}</SettingsTextButton>
    : undefined
  return <SettingsRow name={row.label} note={note === undefined ? undefined : { text: note.text, tone: note.tone, action: retry }}
    isModified={row.isModified} restore={row.isModified && !isRecording ? restore : undefined} state={stateOf(row)}
    marks={{ 'data-oa-shortcut': row.id, 'data-recording': isRecording ? '' : undefined }}>
    <RowKeys {...props} />
  </SettingsRow>
}
