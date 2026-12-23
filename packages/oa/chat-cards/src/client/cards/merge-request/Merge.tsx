/** Host-backed merge request status and actions. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ChangeRequestFrame, ReviewRemark } from '@openatelier/change-requests/types'
import type { ChatCard, ChatCardProps } from '../../../contract.ts'
import { Avatar, CardFrame, CardButton, CardHead, LinkMark, OnceButton, Rows, Tile, type RowItem, type CardState } from '../../view/parts/index.ts'
import { changeRequestOf } from './address.ts'
import css from './merge.module.css'

type Host = Context['remote']['oaChangeRequests']
type Snapshot = Extract<ChangeRequestFrame,{ kind:'read' }>['snapshot']
type Props = ChatCardProps<string,'oaMerge'> & { host: Host; confirm: Context['confirm'] }
const id = '@openatelier/chat-cards/merge-request'

/** Never authorize an operation based on text in a command. @param item - current provider response. @returns available actions. */
export function available(item: Snapshot) {
  const open = item.state === 'open' && !!item.headSha
  const pending = item.checksRollup === 'pending' || item.checks.some(check => check.state === 'pending')
  const failed = item.checksRollup === 'failure' || item.checks.some(check => check.state === 'failure')
  const conflict = item.mergeability === 'conflicting'
  const method = item.mergeMethods[0]
  const ready = open && !!method && !pending && !failed && !item.draft && item.mergeReady && item.mergeability === 'mergeable'
    && item.reviewDecision !== 'changes-requested' && item.reviewDecision !== 'review-required'
  return { pending, failed, conflict, method, ready, rerun:open && failed && item.canRerunChecks }
}

function readCurrent(ref: { current: Snapshot | undefined }) { return ref.current }

function RequestView({ host, confirm, data:url, actions, t }: Props) {
  const [frame, show] = useState<ChangeRequestFrame>()
  const [remarks, describe] = useState<readonly ReviewRemark[]>([])
  const [busy, start] = useState<'merging'|'rerunning'>()
  const [error, fail] = useState<string>()
  const anchor = useRef<HTMLDivElement>(null)
  const latest = useRef<Snapshot | undefined>(undefined)
  const locked = useRef(false)
  const item = frame?.kind === 'read' ? frame.snapshot : undefined
  const number = url.split('/').at(-1) ?? ''
  const open = useCallback(() => { actions.openUrl(url) }, [actions,url])
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function watch() {
      for await (const value of host.follow(url,signal)) {
        if (signal.aborted) break
        latest.current = value.kind === 'read' ? value.snapshot : undefined
        show(value)
      }
    }
    void watch().catch(() => {
      if (signal.aborted) return
      latest.current = undefined
      show({ kind:'unread',reason:'unserved' })
    })
    return () => { latest.current = undefined; controller.abort() }
  }, [host,url])
  const sha = item?.headSha
  useEffect(() => {
    describe([])
    if (!sha) return
    const controller = new AbortController()
    void host.remarks(url,sha,controller.signal).then((result) => {
      if (!controller.signal.aborted && result.ok && result.value.kind === 'read') describe(result.value.remarks)
    }, () => { if (!controller.signal.aborted) describe([]) })
    return () => { controller.abort() }
  },[host,url,sha])
  const perform = useCallback(async (operation: 'merging'|'rerunning') => {
    if (!item || locked.current || latest.current !== item) return
    const caps = available(item)
    const merge = operation === 'merging'
    const method = caps.method
    if (merge ? !caps.ready : !caps.rerun) return
    locked.current = true
    try {
      if (merge) {
        const target = anchor.current?.querySelector('button')
        if (!method || !target) return
        const ok = await confirm.ask({ title:t('ask',{ n:number,branch:item.baseBranch }), body:t('method',{ method }), note:t('note'),
          confirmLabel:t('merge'), danger:false, isEven:true, align:'end', width:420, anchor:target.getBoundingClientRect() })
        if (!ok) return
      }
      const current = readCurrent(latest)
      if (!current || current.headSha !== item.headSha || current.baseBranch !== item.baseBranch ||
        (merge && (!available(current).ready || !method || !current.mergeMethods.includes(method)))) {
        fail(t('unknown'))
        return
      }
      fail(undefined)
      start(operation)
      const response = merge && method ? await host.merge(url,method,item.headSha) : await host.rerunFailedChecks(url,item.headSha)
      if (!response.ok) { fail(t('unknown')); return }
      const outcome = response.value
      if (!outcome.done) {
        if (merge && outcome.reason === 'unauthenticated' && await actions.send(t('fallback',{ n:number }))) return
        fail(outcome.message)
      }
    } catch {
      fail(t('unknown'))
    } finally { locked.current = false; start(undefined) }
  },[item,host,url,number,t,confirm,actions])
  const merge = useCallback(() => { void perform('merging') },[perform])
  const rerun = useCallback(() => { void perform('rerunning') },[perform])
  const help = useCallback(() => {
    if (item?.state === 'merged') return actions.send(t('revert',{ n:number }))
    if (item?.mergeability === 'conflicting') return actions.send(t('resolve',{ branch:item.baseBranch }))
    return actions.send(t('help',{ n:number }))
  },[actions,item,t,number])
  const header = <div className={css.header}>
    <Tile hue="green">⑂</Tile><div><b>{item?.title} #{number}</b>
      {item && <div>{item.headBranch} → {item.baseBranch}　<em>+{item.additions}</em> <strong>−{item.deletions}</strong></div>}
      {!item && <div>{t('unavailable')}</div>}
    </div><CardButton icon={LinkMark} label={t('page')} onPress={open} />
  </div>
  if (!item) return <CardFrame cardId={id}>{header}</CardFrame>
  const { ready, pending, rerun:canRun, conflict } = available(item)
  const failed = item.checks.filter(check => check.state === 'failure')
  const passed = item.checks.filter(check => check.state === 'success')
  const rows: RowItem[] = []
  if (conflict) rows.push({ id:'conflict',state:'failed',name:t('conflict',{ branch:item.baseBranch }),onOpenPage:open })
  for (const [i,check] of item.checks.entries()) {
    if (check.state === 'success') continue
    let mark: CardState = 'skipped'
    if (check.state === 'failure') mark = 'failed'
    if (check.state === 'pending' || (check.state === 'failure' && busy === 'rerunning')) mark = 'running'
    const duration = check.startedAt && check.completedAt ? Date.parse(check.completedAt)-Date.parse(check.startedAt) : undefined
    rows.push({ id:`check-${i}`,name:check.name,state:mark, isOpen:mark === 'failed',
      side:duration === undefined ? undefined : `${Math.round(duration/1000)} s`,
      onOpenPage:() => { actions.openUrl(check.url ?? url) } })
  }
  for (const reviewer of item.reviewers) {
    const rejected = reviewer.verdict === 'changes-requested'
    const comments = remarks.filter(comment => comment.author === reviewer.login)
    const body = comments.map((comment,i) => <div key={i} className={css.comment}>
      <b>{comment.path}{comment.line && `:${comment.line}`}</b><p>{comment.text.slice(0,4000)}</p></div>)
    let mark: CardState = 'waiting'
    const verdict = t(rejected ? 'changes':'approved')
    if (rejected) mark = 'failed'
    if (reviewer.verdict === 'approved') mark = 'passed'
    rows.push({ id:`user-${reviewer.login}`, name:reviewer.login, lead:<Avatar name={reviewer.login} />,state:mark,
      ...mark === 'waiting' ? {} : { note:verdict },
      body:comments.length ? body : undefined, onOpenPage:open })
  }
  if (!item.reviewers.length) rows.push({ id:'none',name:t('noReview'),state:'skipped' })
  if (passed.length) rows.push({ id:'passed',name:t('passed',{ n:passed.length }),state:'passed',
    body:passed.map((check,i) => <p key={i}>{check.name}</p>) })
  if (item.mergeability === 'mergeable') rows.push({ id:'clean',state:'passed',name:t('clear',{ branch:item.baseBranch }),onOpenPage:open })
  let status: CardState = ready ? 'passed':'failed'
  let title = t(ready ? 'ready':'unable')
  if (pending) { status='running'; title=t('pending') }
  if (item.state === 'merged') { status='merged'; title=t('merged') }
  if (item.state === 'closed') { status='skipped'; title=t('closed') }
  if (busy) { status='running'; title=t(busy) }
  const facts = []
  if (failed.length) facts.push({ text:t('failed',{ n:failed.length }) })
  if (passed.length) facts.push({ text:t('passed',{ n:passed.length }) })
  if (item.closedAt) facts.push({ text:new Date(item.closedAt).toLocaleString() })
  const primary = item.state === 'merged' ? t('undo') : t('fix')
  const showHelp = item.state === 'merged' || (item.state === 'open' && (failed.length > 0 || conflict || item.reviewDecision === 'changes-requested'))
  return <CardFrame cardId={id}>{header}
    <CardHead state={status} title={title} facts={facts} actions={<>
      {canRun && <CardButton label={t('rerun')} isDisabled={!!busy} onPress={rerun} />}
      {showHelp && <OnceButton label={primary} sentLabel={t('sent')} onSend={help} kind="primary" />}
      {item.state === 'open' && !pending && <div ref={anchor}>
        <CardButton label={t('merge')} isDisabled={!!busy || !ready} kind="confirm" onPress={merge} /></div>}
    </>} {...failed.length ? { parts:[{ state:'failed',count:failed.length },{ state:'passed',count:passed.length }] } : {}} />
    {error && <p role="alert" className={css.error}>{error}</p>}
    <Rows items={rows} />
  </CardFrame>
}

/** Bind privileged operations only to this built-in view.
 * @param host - change request service.
 * @param confirm - confirmation overlay.
 * @returns one entry for each distinct URL.
 */
export function mergeCard(host: Host, confirm: Context['confirm']): ChatCard<string,'oaMerge'> {
  return { id,locale:'oaMerge',keyOf:url => url, fromCommand:{ read:run => changeRequestOf(run.command,run.output) },
    View:props => <RequestView key={props.data} {...props} host={host} confirm={confirm} /> }
}
