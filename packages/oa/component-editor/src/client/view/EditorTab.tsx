/**
 * The body of a file tab: DSH's document preview, drawn for the tab's file. What the file is, where the reader was and
 * whether it is still there belong to the tab's session and to the preview's own store, so the body may come and go.
 * @module
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { MenuPoint } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { SourceExcerpt } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentInfo, CanvasExcerptMenuTarget } from '@openatelier/canvas/client/contract'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { EditorKind } from '../../contract.ts'
import type { EditorSession } from '../sessions.ts'
import css from './editor.module.css'
import { selectionIn } from './selection.ts'
import { tabInfoOf } from './tab-info.ts'

/** What the registration hands every tab body besides the canvas's own props. */
export interface EditorInjected {
  readonly sessions: Pick<TabSessions<EditorSession>, 'get'>
  /** Open the list of what can be done with a selection; false when nothing takes one. */
  readonly offerExcerpt: (excerpt: CanvasExcerptMenuTarget, point: MenuPoint) => boolean
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo'> & PropsRenderFactories
  & PropsLocale<'oaEditor'> & EditorInjected

/**
 * Draw a file tab.
 * @param props - the canvas's hook for the tab, the Factories, the dictionary and the tabs' models.
 * @returns the file, or that this build cannot show files.
 */
export function EditorTab({ useComponentInfo, renderFactorySlot, sessions, offerExcerpt, t }: Props): ReactNode {
  const info = useComponentInfo<EditorKind>()
  const session = sessions.get(info.component.id)
  // A closed tab may be drawn once more before the canvas takes its body away.
  if (session === undefined) return null
  return <OpenFile key={info.component.id} session={session} info={info} renderFactorySlot={renderFactorySlot}
    offerExcerpt={offerExcerpt} t={t} />
}

/** Pressing the button would otherwise end the selection it is about. */
function keepSelection(event: MouseEvent): void {
  event.preventDefault()
}

/** The preview of a tab that is there. */
function OpenFile({ session, info, renderFactorySlot, offerExcerpt, t }: Pick<Props, 'renderFactorySlot' | 'offerExcerpt' | 't'> & {
  readonly session: EditorSession
  readonly info: CanvasComponentInfo<EditorKind>
}): ReactNode {
  // The body's info is renewed when the tab's record is; the reader only depends on the tab and its card.
  const useTabInfo = useMemo(() => tabInfoOf(session, info), [session, info.component.id, info.component.cardId])
  const root = useRef<HTMLElement>(null)
  const [excerpt, setExcerpt] = useState<SourceExcerpt | null>(null)
  const { path } = session.snapshot.getSnapshot()
  useEffect(() => {
    const section = root.current
    const take = (event: HTMLElementEventMap['dsh-source-selection']) => { setExcerpt(event.detail) }
    if (section === null) return undefined
    // A preview that draws only the lines in view tells what is selected; of any other the page knows.
    let frame = 0
    const read = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (section.querySelector('.cm-editor') === null) setExcerpt(selectionIn(section))
      })
    }
    const { ownerDocument } = section
    section.addEventListener('dsh-source-selection', take)
    ownerDocument.addEventListener('selectionchange', read)
    return () => {
      cancelAnimationFrame(frame)
      section.removeEventListener('dsh-source-selection', take)
      ownerDocument.removeEventListener('selectionchange', read)
    }
  }, [])
  const offer = useCallback((event: MouseEvent) => {
    if (excerpt === null) return
    const { text, firstLine, lastLine } = excerpt
    const lines = firstLine === lastLine ? String(firstLine) : `${String(firstLine)}-${String(lastLine)}`
    const label = `${workspaceTitleOf(path)}:${lines}`
    if (!offerExcerpt({ path, lines, text, label }, { x: event.clientX, y: event.clientY })) return
    event.preventDefault()
    event.stopPropagation()
  }, [offerExcerpt, excerpt, path])
  return (
    <section ref={root} className={css.root} data-oa-editor={path} onContextMenu={offer}>
      {renderFactorySlot('document.preview', { useTabInfo }, { fallback: <p className={css.unavailable} role="alert">{t('unavailable')}</p> })}
      {excerpt !== null && <button type="button" className={css.excerpt} data-oa-excerpt=""
        onMouseDown={keepSelection} onClick={offer}>
        {t('excerpt.add', { lines: excerpt.lastLine - excerpt.firstLine + 1 })}
      </button>}
    </section>
  )
}
