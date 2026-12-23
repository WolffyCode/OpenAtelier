/** Compare raster images loaded from the bound project. */
import { useEffect, useState, type PointerEvent } from 'react'
import type { ChatCard, ChatCardProps, FenceReading } from '../../../contract.ts'
import { fieldsOf, lineOf, listOf, numberOf } from '../../model/fields.ts'
import { readJson } from '../../model/json.ts'
import { CardFrame, CardHead, Skeleton, Tile } from '../../view/parts/index.ts'
import css from './compare.module.css'

interface Mark { x: number; y: number; width: number; height: number; name: string; detail: string | undefined }
interface Pair { before: string; after: string | undefined; title: string | undefined; detail: string | undefined; marks: Mark[] }
const id = '@openatelier/chat-cards/compare'

/** Parse annotation rectangles in percent.
 * @param body - JSON. @param growing - incomplete input. @returns image paths and valid rectangles. */
export function readPair(body: string, growing: boolean): FenceReading<Pair> | undefined {
  const raw = fieldsOf(readJson(body,growing))
  const before = lineOf(raw.before)
  const after = lineOf(raw.after)
  if (!before && !after) return undefined
  const marks = listOf(raw.changes).slice(0, 20).flatMap((value) => {
    const m = fieldsOf(value)
    const name = lineOf(m.name)
    const [x,y,width,height] = [m.x,m.y,m.width,m.height].map(numberOf)
    if (!name || x === undefined || y === undefined || !width || !height) return []
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x+width > 100 || y+height > 100) return []
    return [{ x,y,width,height,name,detail:lineOf(m.detail) }]
  })
  return { kind:'card', data:{ before:before ?? after ?? '', after:before ? after : undefined,
    title:lineOf(raw.title), detail:lineOf(raw.detail), marks } }
}

function samePixels(a: HTMLImageElement, b: HTMLImageElement) {
  if (a.width !== b.width || a.height !== b.height || a.width * a.height > 16_000_000) return false
  const canvas = document.createElement('canvas')
  canvas.width = a.width
  canvas.height = a.height
  const ctx = canvas.getContext('2d',{ willReadFrequently:true })
  if (!ctx) return false
  const bytes = (image: HTMLImageElement) => {
    ctx.clearRect(0,0,a.width,a.height)
    ctx.drawImage(image,0,0)
    return ctx.getImageData(0,0,a.width,a.height).data
  }
  const original = bytes(a)
  const updated = bytes(b)
  return original.every((value,index) => value === updated[index])
}

type Props = ChatCardProps<Pair,'oaCompare'>
interface Loaded { first: HTMLImageElement; second?: HTMLImageElement; equal?: boolean }

function View({ data, actions, t, isWriting }: Props) {
  const [loaded, set] = useState<Loaded>()
  const [mode, change] = useState<'drag'|'side'|'overlay'>('drag')
  const [percent, slide] = useState(50)
  const [chosen, select] = useState(-1)
  useEffect(() => {
    const controller = new AbortController()
    async function image(path: string) {
      const src = await actions.projectContent(path, 'image', controller.signal)
      if (!src || controller.signal.aborted) return undefined
      const tag = new Image()
      tag.src = src
      await tag.decode()
      return tag
    }
    async function load() {
      set(undefined)
      const first = await image(data.before)
      if (!first || controller.signal.aborted) return
      set({ first })
      if (!data.after) return
      const second = await image(data.after)
      if (second) {
        controller.signal.throwIfAborted()
        set({ first,second,equal:samePixels(first,second) })
      }
    }
    void load().catch(() => { if (!controller.signal.aborted) set(undefined) })
    return () => { controller.abort() }
  }, [actions, data.before, data.after])
  if (!loaded) return isWriting ? <Skeleton /> : <p>{[data.before,data.after].join(' ')}</p>
  const { first, second, equal } = loaded
  if (!second) return <><img className={css.single} src={first.src} alt={data.before} />{isWriting && <Skeleton />}</>
  const dimension = (image: HTMLImageElement) => `${image.width} × ${image.height}`
  const sizes = dimension(first) === dimension(second) ? data.detail : `${dimension(first)} / ${dimension(second)}`
  const marks = equal ? [] : data.marks
  const active = marks[chosen]
  const zoom = active ? 2.3 : 1
  const focus = (index: number) => {
    const mark = marks[index]
    const clear = !mark || chosen === index
    select(clear ? -1 : index)
    slide(clear ? 50 : Math.max(0,50 - mark.width * 1.15))
  }
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (mode !== 'drag' || (event.target as Element).closest('button')) return
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId)
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const rect = event.currentTarget.getBoundingClientRect()
    slide(Math.max(0,Math.min(100,(event.clientX-rect.left)*100/rect.width)))
  }
  const ratio = 1/Math.max(first.height/first.width, second.height/second.width)
  let title = data.title ?? t('compare')
  if (marks.length && !data.title) title = t('count',{ n:marks.length })
  if (equal) title = t('same')
  return <CardFrame cardId={id}>
    <div tabIndex={0} onKeyDown={(event) => {
      if (event.key === 'Escape') focus(-1)
      if (/^[1-9]$/u.test(event.key)) focus(Number(event.key)-1)
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        slide(Math.min(100,Math.max(0,percent + (event.key === 'ArrowRight' ? 5 : -5))))
      }
    }}>
      <CardHead title={title} state={equal ? 'passed' : 'running'} sign={equal ? undefined : <Tile hue="blue">◫</Tile>}
        facts={sizes ? [{ text:sizes }] : []} actions={<div className={css.modes}>
          {(['drag','side','overlay'] as const).map(m => <button type="button" key={m} aria-pressed={m === mode}
            onClick={() => { change(m) }}>{t(m)}</button>)}</div>} />
      <div className={css.stage} data-mode={mode} onPointerDown={drag} onPointerMove={drag}>
        {[first,second].map((image,i) => <div className={css.image} key={i} style={{ aspectRatio:ratio,
          clipPath:i && mode === 'drag' ? `inset(0 0 0 ${percent}%)` : undefined, opacity:i && mode === 'overlay' ? 0.5 : 1 }}>
          <img src={image.src} alt={t(i ? 'after':'before')} draggable={false} style={{ transform:active ?
            `translate(${50-(active.x+active.width/2)*zoom}%,${50-(active.y+active.height/2)*zoom}%) scale(${zoom})` : undefined }} />
        </div>)}
        {mode === 'drag' && <i style={{ left:`${percent}%` }}>‹ ›</i>}
        {!active && mode !== 'side' && marks.map((mark,i) => <button type="button" key={i}
          style={{ left:`${mark.x}%`, top:`${mark.y}%`, width:`${mark.width}%`, height:`${mark.height}%` }}
          onClick={() => { focus(i) }}><b>{i+1}</b></button>)}
        <small>{t('before')}</small><small>{t('after')}</small>
      </div>
      <div className={css.legend}>{marks.map((mark,i) => <button type="button" aria-pressed={chosen === i}
        key={i} onClick={() => { focus(i) }}><b>{i+1}</b><span>{mark.name}<small>{mark.detail}</small></span></button>)}</div>
    </div>
  </CardFrame>
}

/** Two views of the same project. */
export const compareCard: ChatCard<Pair,'oaCompare'> = {
  id, locale:'oaCompare', fromFence:{ language:'oa-compare', read:readPair }, View,
}
