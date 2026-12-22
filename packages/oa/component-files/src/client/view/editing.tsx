/**
 * What a tree tab draws while its files are changed (目录树规格 3.5 to 3.7): the field a name is typed in, in the tree's own
 * row; the question over the tree when a name is taken; and the strip at the bottom, which tells how far a copy is and
 * what the last command came to.
 * @module
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { KEYCAPS } from '../editing-keys.ts'
import type { FilesLocaleKey } from '../locales.ts'
import type { FilesTranslate } from '../menu.ts'
import { partsOf, stemLength } from '../names.ts'
import { folderPathOf } from '../paths.ts'
import type { TakenAnswer } from '../carrying.ts'
import type { EditingNotice, Job, Naming, TakenQuestion, TreeEditing } from '../tree-editing.ts'
import css from './editing.module.css'

const ICON_PX = 16
const CLOSE_PX = 12

/** What a name is typed for, and the tab's changes that take it. */
interface NameFieldProps {
  readonly naming: Naming
  readonly editing: Pick<TreeEditing, 'check' | 'finishNaming'>
  readonly t: FilesTranslate
}

/** The icon of what is being named, which follows the name. */
function NamingIcon({ naming, text }: { readonly naming: Naming; readonly text: string }): ReactNode {
  const isFolder = naming.type === 'create' ? naming.isFolder || text.endsWith('/') : naming.item.isFolder
  const within = naming.type === 'create' ? naming.folder : folderPathOf(naming.item.path)
  const path = [within, ...partsOf(text)].join('/')
  return isFolder
    ? <FileTypeIcon folder={path} size={ICON_PX} className={css.icon} />
    : <FileTypeIcon path={path} size={ICON_PX} className={css.icon} />
}

/**
 * The field a name is typed in. It has the keyboard from the start; Enter takes the name, Escape drops it, and leaving
 * the field takes a name that can be used.
 * @param props - what is being named, and what takes the name.
 * @returns the icon and the field, with what is wrong with the name under it.
 */
export function NameField({ naming, editing, t }: NameFieldProps): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  const original = naming.type === 'rename' ? naming.item.name : ''
  const [text, setText] = useState(original)
  const [timesAsked, setTimesAsked] = useState(0)
  const verdict = editing.check(naming, text)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
    if (naming.type === 'rename') input.current?.setSelectionRange(0, stemLength(naming.item.name, naming.item.isFolder))
  }, [naming])
  const finish = (name: string | undefined, isFromKeyboard: boolean): void => { void editing.finishNaming(naming, name, isFromKeyboard) }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // What is typed here is a name, and no key of the tree or the canvas.
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') finish(undefined, true)
    if (event.key !== 'Enter') return
    // The keyboard may be on a row by the time the browser acts on the key, which would press that row.
    event.preventDefault()
    // The folder may have been listed since the name was typed; drawn again, the field says what is wrong now.
    if (editing.check(naming, text)?.level === 'error') setTimesAsked(timesAsked + 1)
    else finish(text, true)
  }
  // An empty field is only wrong once something was asked of it.
  const isSaid = verdict !== undefined && (timesAsked > 0 || text !== original)
  const placeholder = naming.type === 'create' && naming.isFolder ? t('name.folder') : t('name.file')
  return (
    <>
      <NamingIcon naming={naming} text={text} />
      <span className={css.field} data-level={isSaid ? verdict.level : undefined}>
        <input ref={input} value={text} aria-label={t('name.label')} placeholder={placeholder} spellCheck={false} autoComplete="off"
          aria-invalid={isSaid && verdict.level === 'error'} data-oa-files-name
          onChange={(event) => { setText(event.currentTarget.value) }} onKeyDown={onKeyDown}
          onBlur={() => { finish(text, false) }} />
        {isSaid && <span className={css.verdict} role="alert">{t(verdict.key, verdict.params)}</span>}
      </span>
    </>
  )
}

const ANSWERS = [
  ['merge', 'taken.merge'],
  ['keep-both', 'taken.keepBoth'], ['replace', 'taken.replace'], ['skip', 'taken.skip'], ['stop', 'taken.stop'],
] as const satisfies readonly (readonly [TakenAnswer, string])[]

/** What the answers do, by what meets. */
const BODIES = {
  'alike': 'taken.body', 'folders': 'taken.bodyFolders',
  'file-over-folder': 'taken.bodyFileOverFolder', 'folder-over-file': 'taken.bodyFolderOverFile',
} as const satisfies Record<TakenQuestion['clash'], FilesLocaleKey>

/**
 * The question asked when a name is taken, over the tree it is about; other cards go on.
 * @param props - the question and the dictionary.
 * @returns the card, with the keyboard on its first answer.
 */
export function TakenCard({ question, t }: { readonly question: TakenQuestion; readonly t: FilesTranslate }): ReactNode {
  const first = useRef<HTMLButtonElement>(null)
  const [isForAll, setForAll] = useState(false)
  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [question])
  // The first answer loses nothing.
  const answers = ANSWERS.filter(([answer]) => answer !== 'merge' || question.clash === 'folders')
  const title = t('taken.title', { folder: question.folder, name: question.name })
  return (
    <div className={css.veil}>
      <div className={css.question} role="alertdialog" aria-label={title} data-oa-files-taken
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') question.answer('stop', false)
        }}>
        <h3>{title}</h3>
        <p>{t(BODIES[question.clash], { name: question.name })}</p>
        {question.hasMore && (
          <label>
            <input type="checkbox" checked={isForAll} onChange={(event) => { setForAll(event.currentTarget.checked) }} />
            {t(question.clash === 'folders' ? 'taken.forAllFolders' : 'taken.forAll')}
          </label>
        )}
        <div className={css.answers}>
          {answers.map(([answer, label], index) => (
            <button key={answer} ref={index === 0 ? first : undefined} type="button" className={index === 0 ? css.main : css.answer}
              onClick={() => { question.answer(answer, isForAll) }}>{t(label)}</button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** How far something is. */
function JobStrip({ job, t }: { readonly job: Job; readonly t: FilesTranslate }): ReactNode {
  const share = job.total === 0 ? 0 : job.done / job.total
  const counts = { done: String(job.done), total: String(job.total) }
  return (
    <div className={css.strip} role="status" data-oa-files-job>
      <span className={css.said}>{t(job.mode === 'move' ? 'job.move' : 'job.copy', counts)}<small>{job.name}</small></span>
      <button type="button" className={css.stripButton} onClick={job.stop}>{t('job.stop')}</button>
      <i className={css.share} style={{ transform: `scaleX(${String(share)})` }} aria-hidden />
    </div>
  )
}

/** What the last command came to. */
function NoticeStrip({ notice, editing, t }: {
  readonly notice: EditingNotice
  readonly editing: Pick<TreeEditing, 'hush' | 'holdNotice' | 'travel'>
  readonly t: FilesTranslate
}): ReactNode {
  const [isWhyShown, setWhyShown] = useState(false)
  const { text, isBad, failures, canUndo } = notice
  return (
    <div onPointerEnter={() => { editing.holdNotice(true) }} onPointerLeave={() => { editing.holdNotice(false) }}>
      <div className={isBad ? `${css.strip} ${css.bad}` : css.strip} role={isBad ? 'alert' : 'status'} data-oa-files-notice>
        <span className={css.said}>{text}</span>
        {failures.length > 0 && (
          <button type="button" className={css.stripButton} aria-expanded={isWhyShown} onClick={() => { setWhyShown(!isWhyShown) }}>{t('notice.why')}</button>
        )}
        {canUndo && (
          <button type="button" className={css.stripButton} onClick={() => { void editing.travel('undo') }}>{t('notice.undo')}<kbd>{KEYCAPS.undo}</kbd></button>
        )}
        <button type="button" className={css.close} aria-label={t('notice.close')} onClick={() => { editing.hush() }}>
          <Icon name="lucide/x" size={CLOSE_PX} />
        </button>
      </div>
      {isWhyShown && (
        <ul className={css.reasons}>
          {failures.map((failure, index) => <li key={index}><b>{failure.name}</b>{failure.reason}</li>)}
        </ul>
      )}
    </div>
  )
}

/**
 * The strip at the bottom of the tree.
 * @param props - what is running, what the last command came to, and what answers its buttons.
 * @returns the strip; nothing while there is nothing to tell.
 */
export function EditingDock({ job, notice, editing, t }: {
  readonly job: Job | undefined
  readonly notice: EditingNotice | undefined
  readonly editing: Pick<TreeEditing, 'hush' | 'holdNotice' | 'travel'>
  readonly t: FilesTranslate
}): ReactNode {
  if (job === undefined && notice === undefined) return null
  return (
    <div className={css.dock}>
      {job !== undefined && <JobStrip job={job} t={t} />}
      {job === undefined && notice !== undefined && <NoticeStrip key={notice.text} notice={notice} editing={editing} t={t} />}
    </div>
  )
}
