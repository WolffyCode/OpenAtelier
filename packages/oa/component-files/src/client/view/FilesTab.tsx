/**
 * The body of a file tree tab (任务书 12-21「目录树」): the first row names the directory and changes it, and DSH's file
 * browser draws the tree below. An empty tab asks for a directory first. The rows look like the conversation tree's.
 * @module
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { FileBrowserSearch } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { HostObservable, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-host-directory-picker-auto/client'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { derived } from '@openatelier/canvas/client/observable'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { useObserved } from '@openatelier/canvas/client/use-observed'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import type { FilesKind, FilesService } from '../../contract.ts'
import type { TreeLifetime } from '../lifetime.ts'
import css from './files.module.css'

/** What the registration hands every tab body besides the canvas's own props. */
export interface FilesInjected {
  readonly files: Pick<FilesService, 'setDirectory'>
  readonly trees: Pick<TabSessions<TreeLifetime>, 'get'>
  /** The file plugin's service while it is there. */
  readonly editor: HostObservable<EditorService | undefined>
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo'> & PropsRenderFactories
  & PropsLocale<'oaFiles'> & FilesInjected

/** The first row's drawings, as in the conversation tree's top row. */
const ICON_PX = 16
const CHEVRON_PX = 12

/** The file in front among the open ones, for its row to be marked. */
function currentPathOf(editor: EditorService | undefined): HostObservable<string | undefined> {
  return derived(editor === undefined ? [] : [editor.current], () => editor?.current.getSnapshot()?.path)
}

/** Open a file, and leave a trace when it did not open: the canvas shows nothing then. */
async function openFile(editor: EditorService, path: string): Promise<void> {
  const result = await editor.open({ path })
  if (result.status === 'rejected') console.warn('files: the file did not open', path, result.reason)
}

/**
 * Draw a file tree tab.
 * @param props - the canvas's hook for the tab, the Factories, the dictionary, the tabs' lifetimes and the services.
 * @returns the first row and the tree, or the request for a directory.
 */
export function FilesTab({ useComponentInfo, renderFactorySlot, t, files, trees, editor: editorSource }: Props): ReactNode {
  const { component } = useComponentInfo<FilesKind>()
  const { id: tabId, state: { directory } } = component
  const lifetime = trees.get(tabId)
  const editor = useObserved(editorSource)
  const current = useObserved(useMemo(() => currentPathOf(editor), [editor]))
  const [isPicking, setPicking] = useState(false)
  const [notice, setNotice] = useState<string>()
  const onOpen = useMemo(() => editor === undefined
    ? undefined
    : (path: string): void => {
      openFile(editor, path).catch((error: unknown) => { console.error('files: the file did not open', path, error) })
    }, [editor])
  const pick = useCallback(() => {
    setNotice(undefined)
    setPicking(true)
  }, [])
  const onPicked = useCallback((path: string): void => {
    setPicking(false)
    if (path === directory) return
    files.setDirectory(tabId, path).then(
      (result) => { if (result.status === 'rejected') setNotice(t('changeFailed')) },
      () => { setNotice(t('changeFailed')) },
    )
  }, [directory, files, tabId, t])
  const header = useCallback((search?: FileBrowserSearch): ReactNode => (
    <>
      <div className={css.top}>
        <button type="button" className={directory === undefined ? css.folder : `${css.folder} ${css.chosen}`} data-oa-files-folder title={directory}
          aria-label={directory === undefined ? undefined : t('change', { directory })} onClick={pick}>
          <Icon name={directory === undefined ? 'lucide/folder' : 'lucide/folder-open'} size={ICON_PX} />
          <span className={css.name}>{directory === undefined ? t('choose') : workspaceTitleOf(directory) || directory}</span>
          {directory === undefined ? null : <Icon name="lucide/chevron-down" size={CHEVRON_PX} />}
        </button>
        <button type="button" className={css.barButton} data-oa-files-search title={t('search')} aria-label={t('search')}
          disabled={search === undefined} aria-expanded={search?.isOpen === true} onClick={search?.toggle}>
          <Icon name="lucide/search" size={ICON_PX} />
        </button>
      </div>
      {notice === undefined ? null : <p className={css.notice} role="alert">{notice}</p>}
    </>
  ), [directory, notice, pick, t])
  // A closed tab may be drawn once more before the canvas takes its body away.
  if (lifetime === undefined) return null
  return (
    <section className={`${V1_TOKENS_CLASS} ${css.root}`} data-oa-files={directory ?? ''}>
      {directory === undefined
        ? <>{header()}<p className={css.hint}>{t('empty')}</p></>
        : renderFactorySlot('files.browser', { id: tabId, signal: lifetime.signal, directory, current, onOpen, header }, {
          fallback: <>{header()}<p className={css.hint} role="alert">{t('unavailable')}</p></>,
        })}
      {renderFactorySlot('directory.browser', {
        open: isPicking,
        busy: false,
        onPicked,
        onCancel: () => { setPicking(false) },
        onError: (reason) => {
          setPicking(false)
          setNotice(t('chooseFailed', { reason }))
        },
      })}
    </section>
  )
}
