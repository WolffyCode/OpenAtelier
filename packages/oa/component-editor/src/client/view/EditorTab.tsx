/**
 * The body of a file tab: DSH's document preview, drawn for the tab's file. What the file is, where the reader was and
 * whether it is still there belong to the tab's session and to the preview's own store, so the body may come and go.
 * @module
 */
import { useMemo, type ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentInfo } from '@openatelier/canvas/client/contract'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import type { EditorKind } from '../../contract.ts'
import type { EditorSession } from '../sessions.ts'
import css from './editor.module.css'
import { tabInfoOf } from './tab-info.ts'

/** What the registration hands every tab body besides the canvas's own props. */
export interface EditorInjected {
  readonly sessions: Pick<TabSessions<EditorSession>, 'get'>
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo'> & PropsRenderFactories
  & PropsLocale<'oaEditor'> & EditorInjected

/**
 * Draw a file tab.
 * @param props - the canvas's hook for the tab, the Factories, the dictionary and the tabs' models.
 * @returns the file, or that this build cannot show files.
 */
export function EditorTab({ useComponentInfo, renderFactorySlot, sessions, t }: Props): ReactNode {
  const info = useComponentInfo<EditorKind>()
  const session = sessions.get(info.component.id)
  // A closed tab may be drawn once more before the canvas takes its body away.
  if (session === undefined) return null
  return <OpenFile key={info.component.id} session={session} info={info} renderFactorySlot={renderFactorySlot} t={t} />
}

/** The preview of a tab that is there. */
function OpenFile({ session, info, renderFactorySlot, t }: Pick<Props, 'renderFactorySlot' | 't'> & {
  readonly session: EditorSession
  readonly info: CanvasComponentInfo<EditorKind>
}): ReactNode {
  // The body's info is renewed when the tab's record is; the reader only depends on the tab and its card.
  const useTabInfo = useMemo(() => tabInfoOf(session, info), [session, info.component.id, info.component.cardId])
  return (
    <section className={css.root} data-oa-editor={session.snapshot.getSnapshot().path}>
      {renderFactorySlot('document.preview', { useTabInfo }, { fallback: <p className={css.unavailable} role="alert">{t('unavailable')}</p> })}
    </section>
  )
}
