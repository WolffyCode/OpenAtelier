/** The canvas design page of the settings: the canvases at the left, the mode and the bars of the one picked at the right. */
import { useEffect } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  SettingsButton, SettingsFailure, SettingsGroup, SettingsHeading, SettingsQuestion, SettingsRow, SettingsSearch, SettingsSelect,
  SettingsUndo,
} from '@openatelier/settings/client/parts'
import type { BAR_EDITOR_SLOT, BarEditorParts, ConfirmParagraph } from '@openatelier/shell/client/contract'
import { CanvasSquare } from '@openatelier/ui-brand/client/canvas-square'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { CANVAS_MODES, MODE_DESCRIPTIONS, MODE_NAMES } from '../canvas-modes.ts'
import { DEFAULT_DESIGN } from '../canvas-design.ts'
import type { DesignDone, DesignPageModel, DesignPageView, DesignQuestion, DesignRow } from '../design-page-model.ts'
import type { CanvasMode } from '../../extent.ts'
import css from './CanvasDesignPage.module.css'

/** What the page draws from. */
export type CanvasDesignInjected = {
  readonly model: DesignPageModel
  readonly hooks: {
    readonly view: DesignPageModel['view']
    readonly question: HostObservable<DesignQuestion | undefined>
    readonly failure: DesignPageModel['failure']
    readonly done: HostObservable<DesignDone | undefined>
  }
}

type Copy = PropsLocale<'oaCanvas'>['t']

/** The heads of the bar editor's lists, as this page draws its own. */
const EDITOR_PARTS: BarEditorParts = {
  Heading: props => <SettingsHeading level="list" {...props} />,
  Button: SettingsButton,
  SearchField: SettingsSearch,
}

/** One of the things to design. */
function Row({ row, model, t }: { readonly row: DesignRow; readonly model: DesignPageModel; readonly t: Copy }) {
  const name = row.target === DEFAULT_DESIGN ? t('design.default') : row.name
  return <button type="button" className={css.row} data-oa-design={row.target} aria-current={row.isPicked} title={name}
    data-default={row.target === DEFAULT_DESIGN ? '' : undefined} onClick={() => { model.pick(row.target) }}>
    {row.color === undefined ? <span className={css.default}><Icon name="lucide/plus" size={12} /></span> : <CanvasSquare color={row.color} size="button" />}
    <span className={css.words}>
      <span className={css.name}><span>{name}</span>{row.isShown && <em>{t('design.shown')}</em>}</span>
      <small>
        {t(MODE_NAMES[row.mode])}
        {row.hasOwnBars && <> · <i />{t('design.barsChanged')}</>}
      </small>
    </span>
  </button>
}

function Canvases({ view, model, t }: { readonly view: DesignPageView; readonly model: DesignPageModel; readonly t: Copy }) {
  return <div className={css.canvases}>
    <Row row={view.defaultRow} model={model} t={t} />
    <h4>{t('design.canvases')}</h4>
    {view.canSearch && <div className={css.find}><SettingsSearch label={t('design.find')} value={view.query} onChange={model.search} /></div>}
    <div className={css.list} role="group" aria-label={t('design.canvases')}>
      {view.rows.map(row => <Row key={row.target} row={row} model={model} t={t} />)}
      {view.rows.length === 0 && <p>{t('design.notFound')}</p>}
    </div>
  </div>
}

function Mode({ mode, model, t }: { readonly mode: CanvasMode; readonly model: DesignPageModel; readonly t: Copy }) {
  return <SettingsGroup>
    <SettingsRow name={t('mode.heading')} description={t(MODE_DESCRIPTIONS[mode])}>
      <SettingsSelect label={t('mode.heading')} value={mode} onPick={model.setMode}
        options={CANVAS_MODES.map(value => ({ value, label: t(MODE_NAMES[value]) }))} />
    </SettingsRow>
  </SettingsGroup>
}

/** Where the bars of what is picked come from. */
function barsNote({ picked, followers }: DesignPageView, t: Copy): string | undefined {
  if (picked.target === DEFAULT_DESIGN) return followers === 0 ? undefined : t('design.followers', { count: followers })
  return t(picked.hasOwnBars ? 'design.ownBars' : 'design.followsDefault')
}

function BarsHeading({ view, model, t }: { readonly view: DesignPageView; readonly model: DesignPageModel; readonly t: Copy }) {
  const isCanvas = view.picked.target !== DEFAULT_DESIGN
  return <SettingsHeading title={t('design.bars')} note={barsNote(view, t)} warning={view.isHidden ? t('design.hidden') : undefined}>
    {isCanvas && <SettingsButton onClick={model.toggleHidden}>{t(view.isHidden ? 'design.show' : 'design.hide')}</SettingsButton>}
    {isCanvas && view.picked.hasOwnBars && <SettingsButton onClick={model.followDefault}>{t('design.followDefault')}</SettingsButton>}
  </SettingsHeading>
}

function doneWords(done: DesignDone, t: Copy): string {
  switch (done.kind) {
    case 'made-default': return done.followers === 0 ? t('design.madeDefault') : t('design.madeDefaultFor', { count: done.followers })
    case 'followed-default': return t('design.followed')
    case 'restored-default': return t('design.restored')
  }
}

function Paragraph({ parts }: { readonly parts: ConfirmParagraph }) {
  return <p>{parts.map((part, index) => part.isStrong === true ? <strong key={index}>{part.text}</strong> : part.text)}</p>
}

function Question({ question: { request, confirm, cancel }, t }: { readonly question: DesignQuestion; readonly t: Copy }) {
  return <SettingsQuestion title={request.title} startsOn="confirm" holds="pictures" cancelLabel={t('design.cancel')} confirmLabel={request.confirmLabel}
    onCancel={cancel} onConfirm={confirm}>
    <div className={css.question}>
      {request.figure}
      {typeof request.body === 'string' ? <p>{request.body}</p> : request.body?.map((parts, index) => <Paragraph key={index} parts={parts} />)}
      {request.note !== undefined && <p>{request.note}</p>}
    </div>
  </SettingsQuestion>
}

/**
 * @param props - the page's model, the bar editor's slot and the copy.
 * @returns the page.
 */
export function CanvasDesignPage({
  model, useView, useQuestion, useFailure, useDone, renderSlot, t,
}: InjectFace<CanvasDesignInjected> & PropsLocale<'oaCanvas'> & PropsRenderSlots<typeof BAR_EDITOR_SLOT>) {
  const view = useView(value => value)
  const question = useQuestion(value => value)
  const failure = useFailure(value => value)
  const done = useDone(value => value)
  useEffect(() => () => { model.leave() }, [model])
  const { picked } = view
  const isDefault = picked.target === DEFAULT_DESIGN
  return <>
    <div className={css.page} data-locked={view.isConnected ? undefined : ''} inert={!view.isConnected}>
      <Canvases view={view} model={model} t={t} />
      <div className={css.design}>
        <SettingsHeading title={isDefault ? t('design.default') : picked.name} note={isDefault ? t('design.defaultNote') : undefined} isNoteUnder>
          {view.canMakeDefault && <SettingsButton onClick={model.makeDefault}>{t('design.makeDefault')}</SettingsButton>}
          {view.canRestoreDefault && <SettingsButton onClick={model.restoreDefault}>{t('design.restoreDefault')}</SettingsButton>}
        </SettingsHeading>
        <div className={css.mode}><Mode mode={picked.mode} model={model} t={t} /></div>
        {failure === 'mode' && <SettingsFailure text={t('design.modeFailed')} retryLabel={t('design.retry')} onRetry={model.retry} />}
        <BarsHeading view={view} model={model} t={t} />
        {failure === 'bars' && <SettingsFailure text={t('design.barsFailed')} retryLabel={t('design.retry')} onRetry={model.retry} />}
        {renderSlot('oa.shell.bar.editor', { source: model.bars, parts: EDITOR_PARTS })}
      </div>
    </div>
    {done !== undefined && <SettingsUndo text={doneWords(done, t)} undoLabel={t('design.undo')} onUndo={model.undo} />}
    {question !== undefined && <Question question={question} t={t} />}
  </>
}
