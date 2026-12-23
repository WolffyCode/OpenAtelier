/** Turn changes use a compact single-file card or a header with a folded file list. */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import {
  FileTypeIcon, HoverCard, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconInspectOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { changesDiffUrl, type ChangesSummary } from '../changes.ts'
import type { DeliverablesInjected } from './Deliverables.tsx'
import { FileDiff } from './FileDiff.tsx'
import diffCss from './FileDiff.module.css'
import { basename } from './turn-deliverables.ts'
import type { NS } from './locales.ts'
import css from './ChangedFiles.module.css'

type PreviewProps = Pick<InjectFace<DeliverablesInjected>, 'useChangesDiff' | 'loadChangesDiff'>
  & Pick<SessionStandardProps, 'sessionId'>

/** Rows shown before the fold; the design's summary height for a closing message. */
const COLLAPSED_ROWS = 4

const GROUPED = new Intl.NumberFormat('en-US')

/** Added and deleted line counts in the card's colors. */
function Counts({ added, deleted, t }: { added: number; deleted: number } & PropsLocale<typeof NS>) {
  return <>
    <span className={css.added}>{t('changes.added', { count: GROUPED.format(added) })}</span>
    <span className={css.deleted}>{t('changes.deleted', { count: GROUPED.format(deleted) })}</span>
  </>
}

/**
 * Render one turn's changed files. A file shows what changed in it right below its row, and hides it again; a pointer
 * resting on the row for 500ms previews the same. A single file uses only the header.
 * @param props - the recorded summary, the file opener, and localized copy.
 * @returns the card.
 */
export function ChangedFiles({ changes, openFile, t, sessionId, useChangesDiff, loadChangesDiff }: {
  /** The served summary with the sequence of the event that announced it; paths resolve against its `cwd`. */
  changes: Pick<ChangesSummary, 'cwd' | 'files' | 'total' | 'added' | 'deleted'> & { seq: number }
  /** Open a file itself, by its absolute path. */
  openFile: (path: string) => void
} & PropsLocale<typeof NS> & PreviewProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const singleFile = changes.total === 1 ? changes.files[0] : undefined
  const foldable = changes.files.length > COLLAPSED_ROWS
  const rows = foldable && !expanded ? changes.files.slice(0, COLLAPSED_ROWS) : changes.files
  const shared = { cwd: changes.cwd, seq: changes.seq, cardRef, openFile, t, sessionId, useChangesDiff, loadChangesDiff }
  const titleOf = (title: string, icon: ReactNode, counts: ReactNode) => <>
    <span className={css.tile}>{icon}</span>
    <span className={css.titles}>
      <span className={css.title}>{title}</span>
      <span className={css.stat}><span className={css.statCounts}>{counts}</span></span>
    </span>
  </>
  return <div ref={cardRef} className={css.card} data-changed-files data-single={singleFile !== undefined || undefined}>
    {singleFile !== undefined && <ChangedFile {...shared} file={singleFile} index={0} className={css.header}>
      {titleOf(t('changes.singleTitle', { name: basename(singleFile.path) }), <FileTypeIcon path={singleFile.path} size={20} />,
        <FileCounts file={singleFile} t={t} />)}
    </ChangedFile>}
    {singleFile === undefined && <div className={css.header}>
      {titleOf(t('changes.title', { count: String(changes.total) }), <FileTypeIcon kind="code" size={20} />,
        <Counts t={t} added={changes.added} deleted={changes.deleted} />)}
    </div>}
    {singleFile === undefined && <ul className={css.list}>
      {rows.map((file, index) => (
        <li key={file.display}>
          <ChangedFile {...shared} file={file} index={index} className={css.row}>
            <span className={css.path}>{file.display}</span>
            <span className={css.counts}><FileCounts file={file} t={t} /></span>
          </ChangedFile>
        </li>
      ))}
    </ul>}
    {foldable && <button type="button" className={css.toggle}
      aria-expanded={expanded}
      aria-label={t(expanded ? 'changes.collapseAria' : 'changes.expandAria', { count: String(changes.files.length) })}
      onClick={() => { setExpanded(value => !value) }}>
      <span>{t(expanded ? 'changes.collapse' : 'changes.all', { count: String(changes.files.length) })}</span>
      {expanded ? <IconChevronUpOutlineRegular /> : <IconChevronDownOutlineRegular />}
    </button>}
  </div>
}

/** What a file's counts say, or why it has none. */
function FileCounts({ file, t }: { file: ChangesSummary['files'][number] } & PropsLocale<typeof NS>) {
  if (file.binary === true) return t('changes.binary')
  if (file.oversized === true) return t('changes.oversized')
  return <Counts t={t} added={file.added} deleted={file.deleted} />
}

/** One file: a row that shows and hides its comparison below itself, and a button that opens the file. */
function ChangedFile({
  file, index, cwd, seq, cardRef, className, openFile, children, t, ...preview
}: PreviewProps & PropsLocale<typeof NS> & {
  file: ChangesSummary['files'][number]
  /** Its place in the summary. */
  index: number
  cwd: string
  seq: number
  cardRef: RefObject<HTMLDivElement | null>
  className: string | undefined
  openFile: (path: string) => void
  children: ReactNode
}) {
  const descriptionId = useId()
  const [isOpen, setOpen] = useState(false)
  const path = resolveWorkspacePath(cwd, file.path)
  const openLabel = t('changes.openFile', { name: file.display })
  return <>
    <div className={css.line}>
      <div className={css.fill}>
        <HoverCard variant="preview" widthAnchorRef={cardRef} openDelayMs={500} disabled={isOpen}
          content={<div className={`${diffCss.root} ${css.preview}`} data-changes-hover-preview>
            <div className={diffCss.header}><span className={css.previewPath} data-changes-preview-path>{path}</span></div>
            <ChangedFileDiff {...preview} seq={seq} index={index} t={t} />
          </div>}
          anchor={<button type="button" className={className} aria-label={t('changes.viewDiff', { name: file.display })}
            aria-describedby={descriptionId} aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>{children}</button>} />
      </div>
      <Tooltip label={openLabel}>
        <button type="button" className={css.open} aria-label={openLabel} onClick={() => { openFile(path) }}>
          <IconInspectOutlineRegular size={14} />
        </button>
      </Tooltip>
      <span id={descriptionId} hidden>{path}</span>
    </div>
    {isOpen && <div className={`${diffCss.root} ${css.preview} ${css.below}`} data-changes-below>
      <ChangedFileDiff {...preview} seq={seq} index={index} t={t} />
    </div>}
  </>
}

/** Mounted only while the comparison shows, so passing over a row does not read one. */
function ChangedFileDiff({ sessionId, seq, index, useChangesDiff, loadChangesDiff, t }: PreviewProps & {
  seq: number
  index: number
} & PropsLocale<typeof NS>) {
  const state = useChangesDiff(value => value[changesDiffUrl(sessionId, seq, index)])
  useEffect(() => {
    if (state === undefined) void loadChangesDiff(sessionId, seq, index)
  }, [state, sessionId, seq, index, loadChangesDiff])
  const retry = useCallback((): void => { void loadChangesDiff(sessionId, seq, index) }, [loadChangesDiff, sessionId, seq, index])
  return <FileDiff state={state} split={false} wrap={false} t={t} retry={retry} />
}
