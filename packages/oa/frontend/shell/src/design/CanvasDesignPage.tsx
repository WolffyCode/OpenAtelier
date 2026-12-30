/** The canvas design page of the settings: the canvases at the left, the mode and the bars of the one picked at the right. */
import { useSyncExternalStore } from 'react'
import {
  Icon, mountReact, SettingsButton, SettingsGroup, SettingsHeading, SettingsRow, SettingsSearch, SettingsSelect, SettingsUndo,
} from '@openatelier/frontend-ui-react'
import type { CanvasMode } from '@openatelier/frontend-canvas'
import { modes } from '../commands.ts'
import { BarEditor } from './BarEditor.tsx'
import { CanvasSquare } from './CanvasSquare.tsx'
import { ModeQuestion } from './ModeQuestion.tsx'
import type { DesignPageModel, DesignRow, DesignView } from './page-model.ts'
import css from './CanvasDesignPage.module.css'

const descriptions: Record<CanvasMode, string> = {
  free: '往哪都能长，能缩放', right: '只往右长，上下到窗口为止', down: '只往下长，左右到窗口为止', fixed: '画布就是这一屏',
}
const options = modes.map(({ mode, label }) => ({ value: mode, label }))
const modeLabel = (mode: CanvasMode) => options.find(option => option.value === mode)!.label

interface Part { readonly view: DesignView; readonly model: DesignPageModel }

function Row({ row, model }: { readonly row: DesignRow; readonly model: DesignPageModel }) {
  return <button type="button" className={css.row} data-oa-design={row.id ?? 'default'} data-default={row.id === undefined ? '' : undefined}
    aria-current={row.isPicked} title={row.name} onClick={() => { model.pick(row.id) }}>
    {row.color ? <CanvasSquare color={row.color} size="row" /> : <span className={css.default}><Icon name="lucide/plus" size={12} /></span>}
    <span className={css.words}>
      <span className={css.name}><span>{row.name}</span>{row.isShown && <em>正在看</em>}</span>
      <small>{modeLabel(row.mode)}{row.hasOwnBars && <> · <i />边栏改过</>}</small>
    </span>
  </button>
}

function Canvases({ view, model }: Part) {
  return <div className={css.canvases}>
    <Row row={view.defaultRow} model={model} />
    <h4>画布</h4>
    {view.canSearch && <div className={css.find}>
      <SettingsSearch label="找画布" value={view.query} onChange={(query) => { model.search(query) }} />
    </div>}
    <div className={css.list} role="group" aria-label="画布">
      {view.rows.map(row => <Row key={row.id} row={row} model={model} />)}
      {!view.rows.length && <p>没有这张画布</p>}
    </div>
  </div>
}

/** Where the bars of what is picked come from. */
function barsNote({ picked, followers }: DesignView) {
  if (picked.id !== undefined) return picked.hasOwnBars ? '这张自己的摆法' : '跟着默认'
  return followers ? followers + ' 张画布跟着它' : undefined
}

function BarsHeading({ view, model }: Part) {
  const isCanvas = view.picked.id !== undefined
  const { isHidden } = view.bars
  return <SettingsHeading title="边栏图标" note={barsNote(view)} warning={isHidden ? '边栏藏着' : undefined}>
    {isCanvas && <SettingsButton onClick={() => { model.toggleHidden() }}>{isHidden ? '显示出来' : '藏起来'}</SettingsButton>}
    {isCanvas && view.picked.hasOwnBars && <SettingsButton onClick={() => { model.followDefault() }}>恢复成默认</SettingsButton>}
  </SettingsHeading>
}

function CanvasDesignPage({ model }: { readonly model: DesignPageModel }) {
  const view = useSyncExternalStore(model.subscribe, model.getView)
  const { picked, done, question } = view
  const isDefault = picked.id === undefined
  return <>
    <div className={css.page}>
      <Canvases view={view} model={model} />
      <div className={css.design}>
        <SettingsHeading title={picked.name} note={isDefault ? '新建的画布照它来' : undefined} isNoteUnder>
          {view.canMakeDefault && <SettingsButton onClick={() => { model.makeDefault() }}>设成默认</SettingsButton>}
          {view.canRestoreDefault && <SettingsButton onClick={() => { model.restoreDefault() }}>恢复成软件自带的</SettingsButton>}
        </SettingsHeading>
        <div className={css.mode}>
          <SettingsGroup>
            <SettingsRow name="画布模式" description={descriptions[picked.mode]}>
              <SettingsSelect label="画布模式" value={picked.mode} options={options} onPick={(mode) => { void model.setMode(mode) }} />
            </SettingsRow>
          </SettingsGroup>
        </div>
        <BarsHeading view={view} model={model} />
        <BarEditor page={model} bars={view.bars} />
      </div>
    </div>
    {done !== undefined && <SettingsUndo text={done} undoLabel="撤销" onUndo={() => { model.undo() }} />}
    {question && <ModeQuestion question={question} />}
  </>
}

export function mountCanvasDesign(root: HTMLElement, model: DesignPageModel, failed: () => void): () => void {
  return mountReact(root, <CanvasDesignPage model={model} />, failed)
}
