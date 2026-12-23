/** Side-by-side measurements and their individual trials. */
import { useCallback, useEffect, useState } from 'react'
import type { ChatCard, ChatCardProps } from '../../../contract.ts'
import { CardFrame, CardHead, OnceButton } from '../../view/parts/index.ts'
import { benchmarkFile, hyperfine, readBench, type Metrics } from './model.ts'
import css from './bench.module.css'

const id = '@openatelier/chat-cards/bench'
type Metric = Metrics[number]

function word(m: Metric) {
  if (/^(?:[munµ]?s|毫秒|秒|分钟|微秒|纳秒)$/iu.test(m.unit)) return m.rising ? 'slow' : 'fast'
  if (/^(?:[mgtk]?i?b|bytes|字节)$/iu.test(m.unit)) return m.rising ? 'larger' : 'smaller'
  return m.rising ? 'up' : 'down'
}

function Bench({ data, actions, t, notes }: ChatCardProps<Metrics,'oaBench'>) {
  const changed = data.filter(m => !m.flat)
  const unchanged = data.filter(m => m.flat)
  const [index, pick] = useState(0)
  const selected = changed[index]
  const first = changed[0]
  const label = (m: Metric) => `${t(word(m))} ${m.change}`
  const target = selected?.worse ? selected : first
  const message = target && t('repair', { name: target.name, change: label(target) })
  const send = useCallback(() => message ? actions.send(message) : Promise.resolve(false), [message, actions])
  const good = changed.filter(m => !m.worse).length
  let title = t('flat')
  if (first) title = t(changed.every(m => word(m) === 'fast') ? 'faster' : 'better', { n: good })
  if (first?.worse || changed.length === 1) title = first ? `${first.name}${label(first)}` : title
  const samples = selected ? [...selected.before.runs, ...selected.after.runs] : []
  const low = Math.min(...samples)
  const high = Math.max(...samples)
  const position = (n: number) => `${100 * (n - low) / (high - low || 1)}%`
  const sides = ['before','after'] as const
  return <CardFrame cardId={id}>
    <CardHead state={first?.worse ? 'failed' : 'passed'} title={title}
      facts={[...good && first?.worse ? [{ text: t('better',{ n: good }) }] : [],
        ...unchanged.length ? [{ text: t('same',{ n: unchanged.length }) }] : []]}
      actions={target?.worse && <OnceButton kind="primary" label={t('fix')} sentLabel={t('sent')} onSend={send} />} />
    {first && <div className={css.grid} data-five={changed.length === 5} onKeyDown={(event) => {
      if (!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(event.key)) return
      event.preventDefault()
      const delta = ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1
      const next = (index + delta + changed.length) % changed.length
      pick(next)
      event.currentTarget.querySelectorAll('button')[next]?.focus()
    }}>
      {changed.map((m, i) => <button type="button" key={i} data-bad={m.worse} aria-pressed={index === i}
        onClick={() => { pick(index === i ? -1 : i) }}>
        <b>{m.name}</b><strong>{t(word(m))} <span>{m.change}</span></strong>
        <p>{m.why ?? notes.find(n => n.about === m.name)?.text}</p>
        {sides.map(side => <div key={side}>{t(side)}
          <i><em style={{ width: `${100 * m[side].value / Math.max(m.before.value,m.after.value)}%` }} /></i>
          {m[side].value} {m.unit}</div>)}
      </button>)}
    </div>}
    {selected && <section className={css.trials} data-bad={selected.worse}>
      <b>{selected.name}</b>
      {sides.map(side => <div key={side}>{t(side)}
        <i>{selected[side].runs.map((value,i) => <em key={i} title={`${t('trial',{ n:i+1 })} · ${value} ${selected.unit}`}
          style={{ left: position(value) }} />)}<b style={{ left: position(selected[side].value) }} /></i>
        {selected[side].value} {selected.unit}</div>)}
    </section>}
    {unchanged.map((m,i) => <div className={css.flat} key={i}>{m.name}<span>{m.before.value} → {m.after.value} {m.unit}</span></div>)}
  </CardFrame>
}

type Comparison = Metrics | string

function ComparisonView(props: ChatCardProps<Comparison,'oaBench'>) {
  const { data, run, actions } = props
  const [loaded, show] = useState<Metrics>()
  useEffect(() => {
    if (typeof data !== 'string' || !run) return
    show(undefined)
    const scope = new AbortController()
    void actions.projectContent(data,'report',scope.signal).then((output) => {
      if (!scope.signal.aborted && output) show(hyperfine({ ...run,output,isCut:false }))
    }, () => { if (!scope.signal.aborted) show(undefined) })
    return () => { scope.abort() }
  },[data,run,actions])
  const metrics = typeof data === 'string' ? loaded : data
  return metrics ? <Bench {...props} data={metrics} /> : null
}

/** Compare two batches of observations. */
export const benchCard: ChatCard<Comparison,'oaBench'> = {
  id, locale: 'oaBench', View: ComparisonView, fromCommand: { read: run => hyperfine(run) ?? benchmarkFile(run) },
  fromFence: { language: 'oa-bench', read(body, growing) {
    const data = readBench(body, growing)
    return data ? { kind: 'card', data } : undefined
  } },
}
