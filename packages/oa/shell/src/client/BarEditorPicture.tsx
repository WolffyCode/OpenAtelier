/** The picture of a window the bar editor's bars are around: a few cards on it, for show. @module */
import { CanvasSquare } from '@openatelier/ui-brand/client/canvas-square'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShellLocaleKey } from './locales.ts'
import css from './BarEditor.module.css'

/** The cards on a canvas and how wide their lines are, in percent. */
const CARDS: readonly { readonly name: ShellLocaleKey; readonly place: string | undefined; readonly lines: readonly number[] }[] = [
  { name: 'picture.chat', place: css.cardMain, lines: [72, 48, 60, 36, 66, 52, 72, 48] },
  { name: 'picture.files', place: css.cardTop, lines: [72, 48, 60, 36] },
  { name: 'picture.terminal', place: css.cardBottom, lines: [72, 48, 60] },
]

/** What a new card offers, on the picture of a canvas nobody has put anything on yet. */
const GRID: readonly IconName[] = ['g-chat', 'g-list', 'g-folder', 'g-term', 'g-globe']

/** What the picture shows of the canvas. */
export interface BarEditorPictureProps {
  readonly name: string
  /** Its color; undefined for the default, drawn as a new canvas. */
  readonly color: ProjectColorName | undefined
  readonly t: Translate<ShellLocaleKey>
}

/**
 * @param props - the canvas's name and color, and the copy.
 * @returns the window buttons, the canvas button and the cards; nothing of it can be pressed.
 */
export function BarEditorPicture({ name, color, t }: BarEditorPictureProps) {
  return <div className={css.scene} aria-hidden="true">
    <span className={css.lights}><i /><i /><i /></span>
    <span className={css.canvas}>
      {color === undefined ? <i className={css.noColor} /> : <CanvasSquare color={color} size="chip" />}
      <span>{name}</span>
    </span>
    {color === undefined
      ? <div className={`${css.card} ${css.newCard}`}>
        <header>{t('picture.newCard')}</header>
        <div className={css.grid}>
          {GRID.map(glyph => <span key={glyph}><Icon name={glyph} size={16} /></span>)}
        </div>
      </div>
      : CARDS.map(card => <div key={card.name} className={`${css.card} ${card.place}`}>
        <header>{t(card.name)}</header>
        {card.lines.map((width, line) => <u key={line} style={{ width: `${String(width)}%` }} />)}
      </div>)}
  </div>
}
