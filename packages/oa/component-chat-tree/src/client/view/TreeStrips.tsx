/**
 * The strips above the tree's top row (v1's tree-banner.tsx; 对话规格 3.10, 3.11): yellow while
 * the conversation service starts, red with a countdown and 「立即重试」 while the backend is out of reach, and red with
 * 「知道了」 when adding a folder did not work.
 * @module
 */
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useCallback, useEffect, useRef } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Command, TreeSnapshot } from '@openatelier/chat-tree-model'
import css from './tree.module.css'

type Translate = TranslateNS<'oaChatTree'>

const MS_PER_SECOND = 1000

function ConnectionStrip({ snapshot, now, t, send }: {
  readonly snapshot: TreeSnapshot
  readonly now: number
  readonly t: Translate
  readonly send: (command: Command) => void
}) {
  const { connection } = snapshot
  if (connection.phase === 'ready') return null
  if (connection.phase !== 'offline') {
    return <div className={css.banner} data-tone="starting"><span className={css.bannerText}>{t('banner.starting')}</span></div>
  }
  const seconds = connection.retryAt === undefined ? undefined : Math.max(0, Math.ceil((connection.retryAt - now) / MS_PER_SECOND))
  const words = seconds === undefined ? t('banner.offline') : t('banner.retryIn', { seconds })
  return (
    <div className={css.banner} data-tone="offline">
      <span className={css.bannerText}>{words}</span>
      <button type="button" className={css.bannerAction} data-tone="danger" onClick={() => { send({ type: 'retry' }) }}>{t('banner.retry')}</button>
    </div>
  )
}

/** The words of the model's last refusal, for the strip that reports it. */
function issueWords(snapshot: TreeSnapshot, t: Translate): string | undefined {
  const { issue } = snapshot
  if (!issue || snapshot.editing?.error) return undefined
  if (issue.code === 'stale' && issue.action === 'archiveProject') return t('operation.archiveChanged')
  if (issue.code === 'busy' && issue.project) {
    const name = snapshot.projects.find(project => project.id === issue.project)?.title
    if (name && issue.failed?.length) return t('operation.busy', { name, count: issue.failed.length })
  }
  if (issue.action !== 'addProject' && issue.action !== 'relocate') return t('operation.failed')
  if (issue.code === 'alreadyAdded') return t('notice.alreadyAdded')
  const reason = issue.code === 'invalidPath' ? t('row.missing') : issue.reason ?? issue.code
  return t('notice.addFailed', { reason })
}

function Notice({ words, t, dismiss }: { readonly words: string; readonly t: Translate; readonly dismiss: () => void }) {
  return (
    <div className={css.notice} role="alert">
      <span className={css.bannerText}>{words}</span>
      <button type="button" className={css.bannerAction} onClick={dismiss}>{t('notice.dismiss')}</button>
    </div>
  )
}

/**
 * @param props.snapshot - the tree's state now.
 * @param props.now - epoch ms now, for the countdown.
 * @param props.t - the tab's dictionary.
 * @param props.send - sends a command to the tree's model.
 * @returns the strips that apply now.
 */
export function TreeStrips({ snapshot, now, t, send }: {
  readonly snapshot: TreeSnapshot
  readonly now: number
  readonly t: Translate
  readonly send: (command: Command) => void
}) {
  const issue = issueWords(snapshot, t)
  const dismissIssue = useCallback(() => { send({ type: 'dismiss' }) }, [send])
  return (
    <>
      <ConnectionStrip snapshot={snapshot} now={now} t={t} send={send} />
      {issue === undefined ? null : <Notice words={issue} t={t} dismiss={dismissIssue} />}
    </>
  )
}

/** Lifetime of v1's undo offer (tree-banner.tsx). */
const UNDO_MS = 6000

/** Confirmation and undo at the foot of the card. The model owns the exact set of affected conversations.
 * @param props - tree state, dictionary and command sink.
 * @returns The active prompt, if any.
 */
export function TreeFooter({ snapshot, t, send }: {
  readonly snapshot: TreeSnapshot
  readonly t: Translate
  readonly send: (command: Command) => void
}) {
  const { confirmation, undo, selection } = snapshot
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirmation) primary.current?.focus()
  }, [confirmation])
  useEffect(() => {
    if (!undo || confirmation) return undefined
    const timer = setTimeout(() => { send({ type: 'dismissUndo' }) }, UNDO_MS)
    return () => { clearTimeout(timer) }
  }, [confirmation, send, undo])
  if (confirmation) {
    const project = snapshot.projects.find(each => each.id === confirmation.project)
    const title = confirmation.titles[0] || t('row.untitled')
    const count = confirmation.ids.length
    let prompt = t('operation.stopAsk', { name: title })
    if (project) prompt = t('operation.projectAsk', { name: project.title, count })
    else if (selection) prompt = t('selection.stopAsk', { count, running: confirmation.running })
    return (
      <div className={css.footer} role="group" aria-label={prompt} onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        event.preventDefault()
        send({ type: 'cancel' })
      }}>
        <span className={css.bannerText}>
          {prompt}
          {confirmation.work.map((work, index) => <span className={css.work} key={index}>{work}</span>)}
        </span>
        <button ref={primary} type="button" className={css.bannerAction} data-tone={project ? undefined : 'danger'}
          onClick={() => { send({ type: 'confirm' }) }}>
          {project ? t('row.archive') : t('operation.stop')}
        </button>
        <button type="button" className={css.bannerAction} onClick={() => { send({ type: 'cancel' }) }}>{t('operation.cancel')}</button>
      </div>
    )
  }
  if (selection) {
    return <div className={css.footer} data-tone="selection">
      <span className={css.bannerText} role="status">{t('selection.count', { count: selection.count })}</span>
      <button type="button" className={css.selectionArchive} disabled={!selection.count || snapshot.busy.length > 0}
        onClick={() => { send({ type: 'archiveSelection' }) }}>{t('row.archive')}</button>
      <button type="button" className={css.mini} aria-label={t('selection.exit')} title={t('selection.exit')}
        onClick={() => { send({ type: 'exitSelection' }) }}><Icon name="lucide/x" size={14} /></button>
    </div>
  }
  if (!undo) return null
  const words = undo.ids.length === 1
    ? t('operation.single', { name: undo.titles[0] || t('row.untitled') })
    : t('operation.many', { count: undo.ids.length })
  return (
    <div className={css.footer} role="status">
      <span className={css.bannerText}>{words}</span>
      <button type="button" className={css.bannerAction} onClick={() => { send({ type: 'undo' }) }}>{t('operation.undo')}</button>
    </div>
  )
}
