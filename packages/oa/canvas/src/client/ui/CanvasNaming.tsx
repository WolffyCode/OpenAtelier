/**
 * The card that names a canvas and picks its color (S13 四.2, 五, 图 06、08), grown from under the canvas button: a
 * name field, the nine colors, Cancel and Create (or Done). Pointing at a color previews it until the pointer leaves
 * the colors; a click chooses it; ↩ saves, Esc cancels. It only reads the canvas list's model and sends it commands.
 * @module
 */
import { useCallback, useEffect, useRef, type ChangeEvent, type CSSProperties, type KeyboardEvent } from 'react'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { PROJECT_COLOR_NAMES, projectColorVar, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { CanvasNaming, CanvasSummary } from '../../canvases-contract.ts'
import css from './CanvasNaming.module.css'

type Copy = PropsLocale<'oaCanvas'>

/** Attribute on the naming card. */
const NAMING_ATTRIBUTE = 'data-oa-canvas-naming'

/** What the naming card injects: the commands it sends and what it reads. */
export type CanvasNamingInjected = {
  readonly actions: {
    readonly setName: (name: string) => void
    readonly chooseColor: (color: ProjectColorName) => void
    readonly previewColor: (color: ProjectColorName | undefined) => void
    readonly confirm: () => void
    readonly cancel: () => void
  }
  readonly hooks: {
    readonly canvasNaming: HostObservable<CanvasNaming | undefined>
    readonly canvasList: HostObservable<readonly CanvasSummary[]>
  }
}

type NamingProps = InjectFace<CanvasNamingInjected> & Copy

/**
 * The naming card, while it is open.
 * @param props - the card's state, the canvas list, the commands and the copy.
 * @returns the card; nothing while it is shut.
 */
export function CanvasNamingCard(props: NamingProps) {
  const naming = props.useCanvasNaming(value => value)
  if (naming === undefined) return null
  return <OpenCard {...props} naming={naming} />
}

function OpenCard({ naming, actions, useCanvasList, t }: NamingProps & { readonly naming: CanvasNaming }) {
  const field = useRef<HTMLInputElement>(null)
  const isDuplicate = useCanvasList(list => list.some(canvas => canvas.id !== naming.canvasId && canvas.name === naming.name.trim()))
  const isBlank = naming.name.trim() === ''
  const shown = naming.preview ?? naming.color

  useEffect(() => {
    // Making one: the suggested name is all selected, to type over; renaming: the caret goes to the end (S13 四.2, 五).
    const input = field.current
    if (input === null) return
    input.focus({ preventScroll: true })
    if (naming.mode === 'create') input.select()
    else input.setSelectionRange(input.value.length, input.value.length)
    // Only when the card opens: typing must not select the name again.
  }, [naming.mode, naming.canvasId])

  useEffect(() => {
    // A press outside the card cancels it, as Esc does.
    const cancelOutside = (event: PointerEvent) => {
      const isInside = event.target instanceof Element && event.target.closest(`[${NAMING_ATTRIBUTE}]`) !== null
      if (!isInside) actions.cancel()
    }
    window.addEventListener('pointerdown', cancelOutside, true)
    return () => { window.removeEventListener('pointerdown', cancelOutside, true) }
  }, [actions])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    if (event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') actions.cancel()
    else actions.confirm()
  }, [actions])
  const onName = useCallback((event: ChangeEvent<HTMLInputElement>) => { actions.setName(event.target.value) }, [actions])
  const square = { '--oa-square-color': projectColorVar(shown) } as CSSProperties
  const isCreating = naming.mode === 'create'

  return <div
    className={css.card}
    {...{ [NAMING_ATTRIBUTE]: '' }}
    role='dialog'
    aria-label={t(isCreating ? 'naming.createTitle' : 'naming.renameTitle')}
    onKeyDown={onKeyDown}
  >
    <div className={css.head}>
      <span className={css.square} style={square} aria-hidden='true'><Icon name='canvas-default' size={13} /></span>
      {t(isCreating ? 'naming.createTitle' : 'naming.renameTitle')}
    </div>
    <div className={css.body}>
      <label className={css.label}>
        {t('naming.name')}
        <input ref={field} className={css.field} value={naming.name} onChange={onName} spellCheck={false} />
      </label>
      {isDuplicate && <small className={css.duplicate}>{t('naming.duplicate')}</small>}
      <span className={css.label}>{t('naming.color')}</span>
      <div
        className={css.swatches}
        role='radiogroup'
        aria-label={t('naming.color')}
        onPointerLeave={() => { actions.previewColor(undefined) }}
      >
        {PROJECT_COLOR_NAMES.map(color => <button
          key={color}
          type='button'
          role='radio'
          className={css.swatch}
          style={{ '--oa-swatch-color': projectColorVar(color) } as CSSProperties}
          aria-checked={color === naming.color}
          aria-label={t(`color.${color}`)}
          data-pointed={color === naming.preview || undefined}
          onPointerEnter={() => { actions.previewColor(color) }}
          onClick={() => { actions.chooseColor(color) }}
        />)}
      </div>
      <div className={css.colorName}>{naming.preview === undefined ? '' : t('naming.preview', { color: t(`color.${naming.preview}`) })}</div>
    </div>
    <div className={css.foot}>
      <button type='button' className={css.button} onClick={actions.cancel}>{t('naming.cancel')}<kbd>{t('key.esc')}</kbd></button>
      <button type='button' className={`${css.button} ${css.primary}`} disabled={isBlank} onClick={actions.confirm}>
        {t(isCreating ? 'naming.create' : 'naming.save')}<kbd>↩</kbd>
      </button>
    </div>
  </div>
}
