/** Grouped tests, diagnostics and traces. */
import type { AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatCard, ChatCardProps } from '../../../contract.ts'
import { plainOutput } from '../../model/command-line.ts'
import { readJson } from '../../model/json.ts'
import { CardFrame, CardHead, CardButton, CodeSlice, FlashButton, OnceButton, Panes, PlaceLink, Tag } from '../../view/parts/index.ts'
import type { CardState, PaneGroup } from '../../view/parts/index.ts'
import { fromRun, report, review, type Entry, type Report } from './read.ts'
import css from './results.module.css'

type Props = ChatCardProps<Report, 'oaResults'>

type Replay = AgentSessionsService['replayTests']

function Results(props: Props & { replay: Replay }) {
  const { actions, data, replay, run, sessionId, t } = props
  const running = useRef<AbortController | undefined>(undefined)
  const [allowed, allow] = useState(false)
  const [status, setStatus] = useState<'running'|'stopped'|'unavailable'|'manual'>()
  const [manual, replace] = useState<Report>()
  const call = data.kind === 'tests' ? run?.callId : undefined
  useEffect(() => {
    allow(false)
    if (!call) return
    const probe = new AbortController()
    void replay(sessionId,call,false,probe.signal).then((answer) => {
      if (!probe.signal.aborted) allow(answer !== null)
    }, () => { allow(false) })
    return () => { probe.abort(); running.current?.abort() }
  }, [sessionId,call,replay])
  const again = useCallback(() => {
    if (!call) return
    if (running.current) { running.current.abort(); return }
    const scope = new AbortController()
    running.current = scope
    setStatus('running')
    const execute = async () => {
      const result = await replay(sessionId,call,true,scope.signal)
      if (scope.signal.aborted || result === null) return undefined
      if (data.file) return actions.projectContent(data.file,'report',scope.signal)
      return plainOutput(result)
    }
    void execute().catch(() => undefined).then((output) => {
      running.current = undefined
      if (scope.signal.aborted) { setStatus('stopped'); return }
      const next = output && report('tests',output)
      if (!next) { setStatus('unavailable'); return }
      replace(next)
      setStatus('manual')
    })
  }, [sessionId,call,replay,data.file,actions])
  const [loaded, load] = useState<Report>()
  useEffect(() => {
    if (!data.file) return
    const controller = new AbortController()
    void actions.projectContent(data.file, 'report', controller.signal).then((body) => {
      if (!controller.signal.aborted) load(body ? report(data.kind, body) : undefined)
    }, () => { if (!controller.signal.aborted) load(undefined) })
    return () => { controller.abort() }
  }, [actions, data])
  const result = manual ?? (data.file ? loaded : data)
  if (!result) return null
  const button = status === 'running' ? t('stop') : t('repeat')
  const repeat = allowed && <CardButton label={button} onPress={again} />
  return <Summary {...props} data={result} repeat={repeat} status={status && t(status)} key={props.run?.callId} />
}

function Request({ message, label, sent, actions }: { message: string; label: string; sent: string; actions: Props['actions'] }) {
  const send = useCallback(() => actions.send(message), [actions, message])
  return <OnceButton label={label} kind="primary" sentLabel={sent} onSend={send} />
}

function Summary(props: Props & { repeat: React.ReactNode; status: string | undefined }) {
  const { data, actions, t, sessionId, run } = props
  const { rows, kind, counts } = data
  const isTest = kind === 'tests'
  const isStack = kind === 'stack'
  const bucket = `oa.checks:${sessionId}:${run?.callId ?? rows.map(r => r.name).join('|').slice(0, 500)}`
  const [ignored, hide] = useState(() => new Set((localStorage.getItem(bucket) ?? '').split(',').filter(Boolean)))
  const toggle = useCallback((id: string) => {
    const next = new Set(ignored)
    if (!next.delete(id)) next.add(id)
    localStorage.setItem(bucket, [...next].join(','))
    hide(next)
  }, [ignored, bucket])
  const copy = useCallback(() => { void navigator.clipboard.writeText(data.raw ?? '') }, [data.raw])
  const many = kind === 'checks' && rows.length > 50 && rows.some(row => row.rule)
  const groups = useMemo(() => {
    const items = rows.map((row,i) => ({ row, id: String(i) }))
    const keyOf = ({ row }: typeof items[number]) => {
      if (isStack) return row.library ? 'lib' : 'ours'
      if (isTest) return row.path ?? ''
      if (many && row.rule) return row.rule
      return row.state
    }
    const priority = (row: Entry) => ['failed','warning','running','passed'].indexOf(row.state)
    const ordered = isTest || isStack ? items : items.toSorted((a,b) => priority(a.row) - priority(b.row))
    const grouped = Map.groupBy(ordered,keyOf)
    const result: PaneGroup[] = []
    let more = 0
    for (const [key, entries] of grouped) {
      const bad = entries.some(({ row }) => row.state === 'failed')
      if (isTest && rows.length > 100 && !bad && entries.every(e => e.row.state === 'passed')) { more++; continue }
      const shown = entries.filter(e => !isTest || rows.length <= 100 || e.row.state !== 'passed')
      let label = key
      if (isTest) label = key.split('/').at(-1) ?? key
      else if (isStack) label = t(key === 'lib' ? 'lib' : 'ours')
      else if (!many && key === 'failed') label = t('must')
      else if (key === 'warning') label = t('warning')
      else if (key === 'passed') label = t('ok')
      let open = key !== 'passed'
      if (isTest) open = bad || entries.some(e => e.row.state === 'running')
      if (isStack) open = key === 'ours' || !grouped.has('ours')
      result.push({
        id: key, label, side: String(entries.length), isOpen: open,
        ...entries.length > shown.length ? { rest: t('rest', { n: entries.length - shown.length }) } : {},
        items: shown.map(({ row, id }) => {
          let side = ''
          if (row.time !== undefined) side = `${row.time} ms`
          if (isStack && row.line) side = String(row.line)
          const name = isStack && row.time ? `${row.name} × ${row.time}` : row.name
          return { id, state: row.state, name, side, isBad: row.state === 'failed', isDone: ignored.has(id) }
        }),
      })
    }
    if (isTest) result.sort((a,b) => Number(b.isOpen)-Number(a.isOpen))
    return { result, more }
  }, [ignored, isStack, isTest, many, rows, t])
  const count = (state: CardState) => rows.filter(row => row.state === state).length
  const failed = counts?.failed ?? count('failed')
  const passed = counts?.passed ?? count('passed')
  const skipped = counts?.skipped ?? count('skipped')
  const warnings = count('warning')
  const auto = rows.filter(row => row.auto).length
  const total = failed + warnings
  let title = t('clean')
  if (warnings) title = t('hints',{ n:warnings })
  if (failed) title = t('checks',{ n:failed })
  if (many) title = t('organize',{ n:total })
  if (isTest) title = failed ? t('tests',{ n:failed }) : t('success',{ n:passed })
  const running = count('running')
  const waiting = count('waiting')
  if (isTest && !failed && !passed && skipped) title = `${skipped} ${t('skipped')}`
  if (isTest && (running || waiting)) title = `${t('running')} ${rows.length - waiting - running} / ${rows.length}`
  if (data.error) title = data.error
  const parts = [{ state:'failed',count:failed },{ state:'warning',count:warnings },
    { state:'passed',count:passed },{ state:'skipped',count:skipped }] as const
  const facts: { state: CardState; text: string }[] = parts.filter(p => p.count && p.state !== 'failed')
    .map(p => ({ state:p.state, text:`${p.count} ${t(p.state)}` }))
  if (props.status) facts.push({ state:'running', text:props.status })
  let label = t('fixAll')
  let message = t('repairAll',{ n: total })
  if (many && auto) { label = t('auto',{ n:auto }); message = t('autoFix',{ n:auto }) }
  if (isTest) { label = t('fix'); message = t('repair',{ n:failed }) }
  if (isStack) { label = t('fix'); message = t('stackFix',{ name:title.slice(0,240) }) }
  if (!total && !isTest) { label = t('recheck'); message = label }
  let state: CardState = warnings ? 'warning' : 'passed'
  if (failed) state = 'failed'
  if (isTest && !failed && !passed && skipped) state = 'skipped'
  if (running || waiting) state = 'running'
  const detail = useCallback((id: string) => {
    const row = rows[Number(id)]
    if (!row) return null
    return <Detail key={id} {...props} row={row} entryId={id} ignored={ignored.has(id)} toggle={toggle} many={many} />
  }, [rows, props, ignored, toggle, many])
  return <CardFrame cardId={`@openatelier/chat-cards/${kind}`}>
    <CardHead state={state} title={title} facts={isStack ? [] : facts} {...isStack ? {} : { parts }} actions={<>
      {props.repeat}
      {isStack && <FlashButton label={t('copy')} doneLabel={t('copied')} onPress={copy} />}
      {isTest && failed > 0 && <Request label={t('retry')} message={t('again',{ n:failed })} actions={actions} sent={t('asked')} />}
      {(!isTest || failed > 0) && <Request label={label} message={message} actions={actions} sent={t('sent')} />}
    </>} />
    {!!rows.length && <Panes groups={groups.result} isQuiet={!total} detail={detail}
      firstPick={groups.result.flatMap(g => g.items).find(i => i.isBad)?.id ?? groups.result[0]?.items[0]?.id}
      counts={failed && !isStack ? { all: rows.length, bad:failed } : undefined}
      more={groups.more ? t('more',{ n:groups.more }) : undefined}
      words={{ all:t('all'), seeAll:t('seeAll'), close:t('close'), bad:t(isTest ? 'failed' : 'must') }} />}
  </CardFrame>
}

function Detail({ data, actions, notes, t, row, entryId, ignored, toggle, many }: Props & {
  row: Entry
  entryId: string
  ignored: boolean
  toggle: (id: string) => void
  many: boolean
}) {
  const { path, line, state, name, rule } = row
  const [source, setSource] = useState<string>()
  const open = useCallback(() => { if (path) actions.openFile(path,line) }, [actions, path, line])
  const change = useCallback(() => { toggle(entryId) }, [entryId,toggle])
  useEffect(() => {
    if (!path || !line || row.library) return
    const control = new AbortController()
    void actions.projectContent(path,line,control.signal).then((text) => {
      if (!control.signal.aborted) setSource(text)
    }, () => { if (!control.signal.aborted) setSource(undefined) })
    return () => { control.abort() }
  }, [actions,line,path,row.library])
  const where = path && line ? `${path}:${line}` : path
  const detail = row.detail ?? notes.find(n => n.about === name || n.about === where)?.text
  const expected = /Expected:\s*([^\n]+)/iu.exec(row.source ?? '')?.[1]
  const actual = /(?:Received|Actual):\s*([^\n]+)/iu.exec(row.source ?? '')?.[1]
  let status = t(state)
  if (state === 'failed' && data.kind === 'stack') status = t('cause')
  if (state === 'failed' && data.kind === 'checks') status = t('must')
  const changeOne = t('one',{ name:where ? `${name}（${where}）` : name })
  return <div className={css.detail}>
    <Tag state={state}>{status}</Tag> {path && <PlaceLink path={path} line={line} onOpen={open} />}
    <h5>{name}</h5>{detail && <p>{detail}</p>}
    {expected && actual ? <div className={css.pair}><div>{t('expected')}<b>{expected}</b></div>
      <div>{t('actual')}<b>{actual}</b></div></div> : row.source && <CodeSlice text={row.source} />}
    {source && line && <CodeSlice path={path} text={source} firstLine={Math.max(1,line-2)} markedLine={line} />}
    <div className={css.controls}>
      {data.kind === 'checks' && state !== 'passed' && <>
        {!ignored && <Request actions={actions} label={t(many ? 'rule':'fixOne')} sent={t('sent')}
          message={many && rule ? t('ruleFix',{ name:rule }) : changeOne} />}
        <CardButton label={t(ignored ? 'restore':'ignore')} onPress={change} />
      </>}
      {path && <FlashButton label={line ? t('openLine',{ n:line }) : t('open')} doneLabel={t('opened')} onPress={open} />}
      {data.kind === 'tests' && state === 'failed' &&
        <Request label={t('rerun')} message={t('single',{ name })} actions={actions} sent={t('asked')} />}
    </div>
  </div>
}

/** One registration per command family. @param replay - host replay service. @returns the available readers. */
export function resultsCards(replay: Replay): ChatCard<Report,'oaResults'>[] {
  return (['tests','checks','stack'] as const).map(kind => ({
    id: `@openatelier/chat-cards/${kind}`, locale: 'oaResults', View: props => <Results {...props} key={props.run?.callId} replay={replay} />,
    fromCommand: { read: run => fromRun(kind,run) },
    ...kind === 'checks' ? {
      fromFence: { language:'oa-review', read(body: string, growing: boolean) {
        const data = review(readJson(body,growing))
        return data ? { kind:'card' as const, data } : undefined
      } },
    } : {},
  }))
}
