/** Interactive, local-only rendering of a flowchart. */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ChatCard, ChatCardProps } from '../../../contract.ts'
import { CardButton, CardFrame, CardHead, OnceButton, PlaceLink, Tile } from '../../view/parts/index.ts'
import { readFlow, type FlowGraph, type FlowProblem } from './read.ts'
import { placeFlow } from './place.ts'
import css from './flow.module.css'

type Diagram = { graph: FlowGraph } | { problem: FlowProblem; code: string }
type Props = ChatCardProps<Diagram, 'oaFlow'>
const id = '@openatelier/chat-cards/flow'

function Flow(props: Props) {
  const { data, actions, t } = props
  if ('graph' in data) return <Graph {...props} graph={data.graph} />
  return <Broken data={data} actions={actions} t={t} />
}

function Broken({ data, actions, t }: Pick<Props, 'actions' | 't'> & { data: { problem: FlowProblem; code: string } }) {
  const { line, expected } = data.problem
  const reason = t('broken', { line, reason: expected || t(data.problem.reason) })
  const redraw = useCallback(() => actions.send(t('redraw', { reason })), [actions, reason, t])
  return <CardFrame cardId={id}>
    <CardHead state="failed" title={reason} actions={<OnceButton label={t('retry')} sentLabel={t('sent')}
      onSend={redraw} />} />
    <pre className={css.code}>{data.code.split('\n').map((s, i) =>
      <div key={i} data-error={i + 1 === line}>{i + 1} {s}</div>)}</pre>
  </CardFrame>
}

function Graph({ graph, actions, isWriting, t }: Props & { graph: FlowGraph }) {
  const { nodes, edges } = graph
  const marker = useId()
  const [picked, pick] = useState<string>()
  const [tour, visit] = useState<string[]>([])
  const [large, enlarge] = useState(false)
  const [zoom, resize] = useState<number>()
  const [offset, move] = useState({ x: 0, y: 0 })
  const host = useRef<HTMLDivElement>(null)
  const [width, measure] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => { if (entry) measure(entry.contentRect.width) })
    if (host.current) observer.observe(host.current)
    return () => { observer.disconnect() }
  }, [])
  const layout = useMemo(() => placeFlow(graph, (key) => {
    const name = nodes.find(node => node.id === key)?.name ?? ''
    return Math.min(300, Math.max(136, Array.from(name).length * 15 + 42))
  }), [graph, nodes])
  const scale = zoom ?? Math.min(1, (width || layout.width) / layout.width, (host.current?.clientHeight || 416) / layout.height)
  const active = nodes.find(n => n.id === picked) ?? nodes[0]
  const next = edges.filter(e => e.from === active?.id)
  const select = (key: string) => { pick(key); visit([]) }
  const step = next[0]?.to
  useEffect(() => {
    if (!tour.length || !step || tour.includes(step) || active?.kind === 'end') return
    const timer = setTimeout(() => { pick(step); visit([...tour, step]) }, 900)
    return () => { clearTimeout(timer) }
  }, [tour, step, active?.kind])
  const reset = useCallback(() => { resize(undefined); move({ x: 0, y: 0 }) }, [])
  const play = useCallback(() => {
    const start = nodes[0]?.id
    if (start) { pick(start); visit([start]) }
  }, [nodes])
  const expand = useCallback(() => { enlarge(!large); reset() }, [large, reset])
  const open = useCallback((path: string, line?: number) => { actions.openFile(path, line) }, [actions])
  if (!active) return null
  const zoomLabel = large ? t('close') : t('large')
  const direction: Record<string, [number, number]> = { ArrowRight: [1,0], ArrowLeft: [-1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }
  const jump = (key: string) => {
    const [dx, dy] = direction[key] ?? [0, 0]
    const here = layout.nodes.find(node => node.id === active.id)
    if (!here) return
    const candidates = layout.nodes.filter(n => (n.x - here.x) * dx + (n.y - here.y) * dy > 0)
    const distance = (n: typeof here) => Math.hypot(n.x - here.x, n.y - here.y)
    const target = candidates.sort((a,b) => distance(a) - distance(b))[0]
    if (target) select(target.id)
  }
  return <CardFrame cardId={id}>
    <div className={css.wrapper} data-large={large} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); enlarge(false); reset() }
      if (Object.hasOwn(direction, event.key)) { event.preventDefault(); jump(event.key) }
    }}>
      <CardHead state="running" sign={<Tile hue="blue">⑂</Tile>} title={graph.title || t('diagram')}
        facts={(['start','ask','work','end'] as const).map(kind => ({ text: t(kind) }))}
        actions={isWriting ? undefined : <>
          <CardButton label={t('play')} kind="primary" onPress={play} />
          <CardButton label={zoomLabel} onPress={expand} />
        </>} />
      <div className={css.body}>
        <div ref={host} className={css.stage} onPointerDown={(event) => {
          if (!(event.target as Element).closest('button')) event.currentTarget.setPointerCapture(event.pointerId)
        }} onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          move(last => ({ x: last.x + event.movementX, y: last.y + event.movementY }))
        }}>
          <div className={css.paper} style={{ width: layout.width, height: layout.height,
            transform: `translate(${offset.x}px,${offset.y}px) scale(${scale})` }}>
            <svg width={layout.width} height={layout.height}>
              <defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M1 1L7 4L1 7" stroke="context-stroke" fill="none" /></marker></defs>
              {layout.edges.map(({ edge, points, label }, i) => <g key={i}>
                <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="none"
                  stroke={edge.from === active.id ? 'var(--card-running)' : 'currentColor'} strokeWidth={2}
                  strokeDasharray={edge.isDashed ? '5 4' : undefined} markerEnd={`url(#${marker})`} />
                <text x={label.x} y={label.y + 5} textAnchor="middle">{edge.label}</text>
              </g>)}
            </svg>
            {layout.nodes.map(({ id: key, x, y, width: w, height }) => {
              const node = nodes.find(n => n.id === key)
              if (!node) return null
              return <button type="button" key={key} data-kind={node.kind} aria-pressed={key === active.id}
                style={{ left: x, top: y, width: w, height }} title={node.name} onClick={() => { select(key) }}>
                {{ start: '▷', ask: '?', work: '≡', end: '✓' }[node.kind]} {node.name}
              </button>
            })}
          </div>
          <div className={css.zoom}>
            <button type="button" onClick={() => { resize(Math.min(2.5, scale + 0.1)) }}>＋</button>
            <button type="button" onClick={reset}>{Math.round(scale * 100)}%</button>
            <button type="button" onClick={() => { resize(Math.max(0.4, scale - 0.1)) }}>−</button>
          </div>
        </div>
        <aside className={css.detail}>
          <small>{t(active.kind)}</small><h3>{active.name}</h3>{active.note && <p>{active.note}</p>}
          {active.file && <PlaceLink path={active.file} line={active.line} onOpen={open} />}
          {next.length > 0 && <p>{t('next')}</p>}
          {next.map((edge, i) => <button type="button" key={i} onClick={() => { select(edge.to) }}>
            {nodes.find(node => node.id === edge.to)?.name}</button>)}
        </aside>
      </div>
    </div>
  </CardFrame>
}

/** Only flowcharts claim the Mermaid fence. */
export const flowCard: ChatCard<Diagram, 'oaFlow'> = {
  id, locale: 'oaFlow', View: Flow,
  fromFence: {
    language: 'mermaid',
    read(code, growing) {
      const result = readFlow(code, growing)
      if (result.kind === 'graph') return { kind: 'card', data: { graph: result.graph } }
      if (result.kind === 'broken') return { kind: 'card', data: { code, problem: result.problem } }
      return undefined
    },
  },
}
