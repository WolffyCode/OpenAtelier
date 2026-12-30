/** The settings: the tree of pages at the left, the way to the page shown and its content at the right. */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import type { Dispose, SettingsPanel as PanelHost } from '@openatelier/frontend-plugin-kernel'
import { followScrolling, Icon, mountReact, QUIET_SCROLL_CLASS, SETTINGS_ROW_ANCHOR, useModalLayer } from '@openatelier/frontend-ui-react'
import { PanelModel, type PanelView } from '../../model/panel.ts'
import { SettingsNav } from './SettingsNav.tsx'
import css from './SettingsPanel.module.css'

function Heading({ heading, open }: Pick<PanelView, 'heading'> & { readonly open: (id: string) => void }) {
  if (typeof heading === 'string') return <h2 className={css.title}>{heading}</h2>
  return <ol className={css.path}>
    {heading.map(({ label, id }, index) => <li key={label} aria-current={index === heading.length - 1 ? 'page' : undefined}>
      {index > 0 && <Icon name="lucide/chevron-right" size={13} />}
      {id === undefined ? <span title={label}>{label}</span> : <button type="button" onClick={() => { open(id) }}>{label}</button>}
    </li>)}
  </ol>
}

/** Scroll to the row of the page that was asked for and light it up once. The page may still be loading. */
function useAskedRow(content: RefObject<HTMLElement | null>, askedRow: PanelView['askedRow']) {
  useEffect(() => {
    const root = content.current
    if (!root || !askedRow) return
    const place = root
    const { anchor } = askedRow
    let row: HTMLElement | null = null
    const settle = () => { delete row?.dataset.found }
    function light() {
      row = place.querySelector<HTMLElement>(`[${SETTINGS_ROW_ANCHOR}="${CSS.escape(anchor)}"]`)
      if (!row) return
      arrivals.disconnect()
      row.scrollIntoView({ block: 'center' })
      row.dataset.found = ''
      row.addEventListener('animationend', settle, { once: true })
    }
    const arrivals = new MutationObserver(light)
    arrivals.observe(root, { childList: true, subtree: true })
    light()
    return () => {
      arrivals.disconnect()
      row?.removeEventListener('animationend', settle)
      settle()
    }
  }, [content, askedRow])
}

interface PageProps {
  readonly host: PanelHost
  readonly model: PanelModel
  readonly view: PanelView
}

/** The page of one row, which another plugin draws. It stays while the user moves among the pages under it. */
function Page({ host, model, view }: PageProps) {
  const content = useRef<HTMLDivElement>(null)
  const { rowId, pageId } = view
  useEffect(() => { content.current?.scrollTo({ top: 0 }) }, [pageId])
  useEffect(() => {
    if (rowId === undefined) return
    const scroller = content.current!
    const page = host.mount(scroller, rowId, {
      current: () => model.current(), show: id => model.open(id), onShow: listener => model.onMove(listener), scroller,
    }, id => model.open(id))
    return () => { page.dispose() }
  }, [host, model, rowId])
  useAskedRow(content, view.askedRow)
  return <section className={css.main}>
    <header className={css.head}><Heading heading={view.heading} open={(id) => { model.open(id) }} /></header>
    <div ref={content} className={css.content} data-oa-settings-page={pageId} />
  </section>
}

function SettingsPanel({ host, model }: Pick<PageProps, 'host' | 'model'>) {
  const view = useSyncExternalStore(model.subscribe, model.getView)
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, host.close)
  useEffect(() => followScrolling(panel.current), [])
  return <div ref={panel} tabIndex={-1} className={`${css.panel} ${QUIET_SCROLL_CLASS}`} role="dialog" aria-label="设置" aria-modal="true"
    data-oa-settings-frame="">
    <SettingsNav model={model} view={view} close={host.close} />
    <Page key={view.rowId} host={host} model={model} view={view} />
  </div>
}

/** Follow what waits on each page, also of pages that come later. */
function followMarks(host: PanelHost, model: PanelModel): { refresh(): void; dispose(): void } {
  const stops = new Map<string, Dispose>()
  function refresh() {
    const ids = new Set(host.rows().map(row => row.id))
    for (const [id, stop] of stops) {
      if (ids.has(id)) continue
      stop()
      stops.delete(id)
    }
    for (const id of ids) if (!stops.has(id)) stops.set(id, host.watchMark(id, mark => model.mark(id, mark)))
  }
  refresh()
  return { refresh, dispose() { for (const stop of stops.values()) stop() } }
}

export function mountPanel(root: HTMLElement, host: PanelHost): () => void {
  const model = new PanelModel(host)
  const marks = followMarks(host, model)
  const stop = host.subscribe(() => {
    model.refresh()
    marks.refresh()
  })
  const unmount = mountReact(root, <SettingsPanel host={host} model={model} />, () => host.failed('broken'))
  return () => {
    stop()
    marks.dispose()
    unmount()
  }
}
