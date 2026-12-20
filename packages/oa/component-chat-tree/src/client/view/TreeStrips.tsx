/**
 * The strips above the tree's top row (v1's tree-banner.tsx; 对话规格 3.10, 3.11): yellow while
 * the conversation service starts, red with a countdown and 「立即重试」 while the backend is out of reach, and red with
 * 「知道了」 when adding a folder did not work.
 * @module
 */
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Command, TreeEvent, TreeModel, TreeSnapshot } from '@openatelier/chat-tree-model'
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
  const failure = snapshot.confirmation?.detach?.failed
  const retry = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (failure) retry.current?.focus()
  }, [failure])
  if (failure) {
    const name = snapshot.confirmation?.titles[0] || t('row.untitled')
    const reason = snapshot.issue?.reason || t('operation.failed')
    return <div className={css.notice} role="alert" onKeyDown={(event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      send({ type: 'cancel' })
    }}>
      <span className={css.bannerText}>{t('detach.failure', { name, reason })}</span>
      <button ref={retry} type="button" className={css.bannerAction} onClick={() => send({ type: 'confirm' })}>{t('detach.retry')}</button>
      <button type="button" className={css.bannerAction} onClick={() => send({ type: 'cancel' })}>{t('notice.dismiss')}</button>
    </div>
  }
  return (
    <>
      <ConnectionStrip snapshot={snapshot} now={now} t={t} send={send} />
      {issue === undefined ? null : <Notice words={issue} t={t} dismiss={dismissIssue} />}
    </>
  )
}

/** The archive offer and the non-undoable detachment message both last six seconds (3.5, 3.13). */
const NOTICE_MS = 6000

function detachImpact(request: NonNullable<TreeSnapshot['confirmation']>, t: Translate): string {
  const detail = request.detach
  if (!detail) return ''
  const parent = detail.parentTitle ?? t('row.untitled')
  if (request.running) {
    const work = t('detach.work', { work: request.work.join(t('detach.sep')) || t('state.running') })
    return t('detach.stopImpact', { work, wait: t('detach.wait', { parent }) })
  }
  const project = detail.projectTitle ?? t('section.unassigned')
  const move = t('detach.move', { parent, project })
  const children = detail.descendants ? t('detach.join', { count: detail.descendants }) : ''
  return t('detach.plan', { move, children, keep: t('detach.keep') })
}

/** Confirmation and undo at the foot of the card. The model owns the exact set of affected conversations.
 * @param props - tree state, dictionary and command sink.
 * @returns The active prompt, if any.
 */
export function TreeFooter({ model, snapshot, t, send }: {
  readonly model: TreeModel
  readonly snapshot: TreeSnapshot
  readonly t: Translate
  readonly send: (command: Command) => void
}) {
  const { confirmation, undo, selection } = snapshot
  const [detached, setDetached] = useState<Extract<TreeEvent, { type: 'detached' }>>()
  useEffect(() => model.onEvent((event) => {
    if (event.type === 'detached') setDetached(event)
  }), [model])
  useEffect(() => {
    if (!detached) return undefined
    const timer = setTimeout(() => setDetached(undefined), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [detached])
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirmation) primary.current?.focus()
  }, [confirmation])
  useEffect(() => {
    if (!undo || confirmation) return undefined
    const timer = setTimeout(() => { send({ type: 'dismissUndo' }) }, NOTICE_MS)
    return () => { clearTimeout(timer) }
  }, [confirmation, send, undo])
  if (confirmation) {
    if (confirmation.detach?.failed) return null
    const project = snapshot.projects.find(each => each.id === confirmation.project)
    const title = confirmation.titles[0] || t('row.untitled')
    const count = confirmation.ids.length
    let prompt = t('operation.stopAsk', { name: title })
    let action = project ? t('row.archive') : t('operation.stop')
    if (confirmation.detach) {
      prompt = t(confirmation.running ? 'detach.stopAsk' : 'detach.ask', { name: title })
      action = t(confirmation.running ? 'detach.stop' : 'detach.confirm')
    } else if (project) prompt = t('operation.projectAsk', { name: project.title, count })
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
          {confirmation.detach && <span className={css.work}>{detachImpact(confirmation, t)}</span>}
          {!confirmation.detach && confirmation.work.map((work, index) => <span className={css.work} key={index}>{work}</span>)}
        </span>
        <button ref={primary} type="button" className={css.bannerAction} data-tone={confirmation.running ? 'danger' : undefined}
          onClick={() => { send({ type: 'confirm' }) }}>
          {action}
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
  if (detached && !undo) {
    const project = snapshot.projects.find(item => item.id === detached.project)?.title ?? t('section.unassigned')
    const children = detached.descendants ? t('detach.follow', { count: detached.descendants }) : ''
    return <div className={css.footer} role="status">
      <span className={css.bannerText}>{t('detach.done', { name: detached.title ?? t('row.untitled') })}
        <span className={css.work}>{t('detach.complete', { at: t('detach.at', { project }), children })}</span>
      </span>
    </div>
  }
  if (!undo) return null
  const words = undo.ids.length === 1
    ? t('operation.single', { name: undo.titles[0] || t('row.untitled') })
    : t('operation.many', { count: undo.ids.length })
  return (
    <div className={css.footer} role="status">
      <span className={css.bannerText}>{words}
        {!!undo.hidden && <span className={css.work}>{t('child.hidden', { count: undo.hidden })}</span>}
      </span>
      <button type="button" className={css.bannerAction} onClick={() => { send({ type: 'undo' }) }}>{t('operation.undo')}</button>
    </div>
  )
}
