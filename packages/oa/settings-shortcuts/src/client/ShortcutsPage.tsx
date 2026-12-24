/** The shortcuts page of the settings: search over it, the groups at the left, the rows at the right. */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/settings/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { heldModifiers, keyPressOf } from './key-press.ts'
import { Row } from './ShortcutRow.tsx'
import type { ShortcutsModel, ShortcutsView } from './shortcuts-model.ts'
import { useShownGroup } from './use-shown-group.ts'
import css from './ShortcutsPage.module.css'

interface PartProps {
  readonly view: ShortcutsView
  readonly model: ShortcutsModel
  readonly t: TranslateNS<'oaShortcuts'>
}

/** Hand every key to the model before anything else in the window has it, for as long as the page is shown. */
function useKeys(model: ShortcutsModel): void {
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if (event.isComposing || !model.press(keyPressOf(event))) return
      event.preventDefault()
      event.stopPropagation()
    }
    const up = (event: KeyboardEvent): void => { model.hold(heldModifiers(event)) }
    // Letting go of the keys goes unseen while another window has the keyboard.
    const blur = (): void => { model.hold([]) }
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
      model.leave()
    }
  }, [model])
}

function Broken({ view, model, t }: PartProps) {
  if (view.broken === undefined) return null
  return <div className={css.broken} role="alert">
    <Icon name="lucide/triangle-alert" size={16} />
    <div><b>{view.broken.title}</b><p>{t('broken.locked')}</p></div>
    {view.broken.canOpenFile && <button type="button" className={css.button} onClick={() => { model.openFile() }}>{t('broken.open')}</button>}
    <button type="button" className={css.button} onClick={() => { model.reload() }}>{t('broken.reload')}</button>
  </div>
}

function Find({ view, model, t }: PartProps) {
  const words = t('find', view.example)
  const onKeyDown = (event: ReactKeyboardEvent): void => {
    if (event.key !== 'Escape' || view.query === '' || event.nativeEvent.isComposing) return
    event.preventDefault()
    model.search('')
  }
  return <div className={css.find}>
    <label className={css.field}>
      <Icon name="lucide/search" size={16} />
      <input type="text" role="searchbox" aria-label={words} placeholder={words} value={view.query}
        onChange={(event) => { model.search(event.target.value) }} onKeyDown={onKeyDown} />
    </label>
    <button type="button" className={css.button} aria-pressed={view.isFinding} data-oa-shortcut-find="" onClick={() => { model.toggleFinding() }}>
      <Icon name="lucide/keyboard" size={16} />{t(view.isFinding ? 'find.press' : 'find.byKey')}
    </button>
  </div>
}

/** The question before every default is restored: both answers look the same, and neither has the keyboard. */
function ResetQuestion({ view, model, t }: PartProps) {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, true, () => { model.answerReset(false) })
  return <div className={css.question}>
    <div ref={box} role="alertdialog" aria-modal="true" aria-label={t('reset.title')}>
      <div tabIndex={-1} data-modal-autofocus="">
        <b>{t('reset.title')}</b>
        <p>{t('reset.body', { count: view.modifiedCount })}</p>
      </div>
      <div className={css.two}>
        <button type="button" className={css.button} onClick={() => { model.answerReset(false) }}>{t('cancel')}</button>
        <button type="button" className={css.button} onClick={() => { model.answerReset(true) }}>{t('reset.confirm')}</button>
      </div>
    </div>
  </div>
}

function Rows({ view, model, t }: PartProps) {
  const list = useRef<HTMLDivElement>(null)
  const { shownGroup, goTo } = useShownGroup(list, view.groups.map(group => group.id))
  return <div className={css.columns} inert={view.isLocked} data-locked={view.isLocked ? '' : undefined}>
    <nav aria-label={t('groups')}>
      <div className={css.groups}>
        {view.groups.map(group => <button key={group.id} type="button" aria-current={group.id === shownGroup ? 'true' : undefined}
          onClick={() => { goTo(group.id) }}>
          <span>{group.label}</span>
          {group.isModified && <i role="img" aria-label={t('group.modified')} title={t('group.modified')} />}
          <small>{group.rows.length}</small>
        </button>)}
      </div>
      {view.modifiedCount > 0 && <div className={css.reset}>
        <span>{t('modified.count', { count: view.modifiedCount })}</span>
        <button type="button" className={css.button} onClick={() => { model.askReset() }}>{t('reset')}</button>
        {view.hasResetFailed && <p role="status">{t('save.failed')}</p>}
      </div>}
    </nav>
    <div ref={list}>
      {view.groups.map(group => <section key={group.id} className={css.group} aria-label={group.label} data-oa-shortcut-group={group.id}>
        <h3>{group.label}</h3>
        <ul>{group.rows.map(row => <Row key={row.id} row={row} model={model} t={t} />)}</ul>
      </section>)}
    </div>
  </div>
}

type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaShortcuts'> & InjectFace<{
  model: ShortcutsModel
  hooks: { view: HostObservable<ShortcutsView> }
}>

/** Draw the page.
 * @param props - the model, its view and the copy.
 * @returns the page.
 */
export function ShortcutsPage({ model, useView, t }: PageProps) {
  const view = useView(state => state)
  useKeys(model)
  const parts = { view, model, t }
  const isEmpty = view.groups.length === 0
  return <div className={css.page}
    onPointerDownCapture={(event) => {
      // A press anywhere but on the row being changed, or on the button waiting for keys, gives up on it.
      const target = event.target as Element
      const isOwn = target.closest('[data-recording], [data-oa-shortcut-find]') !== null
      if (!isOwn) model.cancel()
    }}>
    <Broken {...parts} />
    <Find {...parts} />
    {isEmpty ? <p className={css.none} role="status">{t('find.none', { query: view.query.trim() })}</p> : <Rows {...parts} />}
    {view.isAskingReset && <ResetQuestion {...parts} />}
  </div>
}
