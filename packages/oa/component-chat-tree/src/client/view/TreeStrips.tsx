/**
 * The strips above the tree's top row (v1's tree-banner.tsx; 对话规格 3.10, 3.11): yellow while
 * the conversation service starts, red with a countdown and 「立即重试」 while the backend is out of reach, and red with
 * 「知道了」 when adding a folder did not work.
 * @module
 */
import { useCallback } from 'react'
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
function issueWords(issue: NonNullable<TreeSnapshot['issue']>, t: Translate): string | undefined {
  if (issue.action !== 'addProject') return undefined
  if (issue.code === 'alreadyAdded') return t('notice.alreadyAdded')
  return t('notice.addFailed', { reason: issue.reason ?? issue.code })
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
 * @param props.pickError - why the folder chooser itself failed, while it is to be said.
 * @param props.dismissPickError - forget it.
 * @returns the strips that apply now.
 */
export function TreeStrips({ snapshot, now, t, send, pickError, dismissPickError }: {
  readonly snapshot: TreeSnapshot
  readonly now: number
  readonly t: Translate
  readonly send: (command: Command) => void
  readonly pickError: string | undefined
  readonly dismissPickError: () => void
}) {
  const issue = snapshot.issue === null ? undefined : issueWords(snapshot.issue, t)
  const dismissIssue = useCallback(() => { send({ type: 'dismiss' }) }, [send])
  return (
    <>
      <ConnectionStrip snapshot={snapshot} now={now} t={t} send={send} />
      {issue === undefined ? null : <Notice words={issue} t={t} dismiss={dismissIssue} />}
      {pickError === undefined ? null : <Notice words={t('notice.addFailed', { reason: pickError })} t={t} dismiss={dismissPickError} />}
    </>
  )
}
