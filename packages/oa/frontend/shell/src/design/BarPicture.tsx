import { Icon } from '@openatelier/frontend-ui-react'
import css from './BarEditor.module.css'

/** The cards on a canvas and how wide their lines are, in percent. */
const cards = [
  { name: '对话', place: css.cardMain, lines: [72, 48, 60, 36, 66, 52, 72, 48] },
  { name: '目录树', place: css.cardTop, lines: [72, 48, 60, 36] },
  { name: '终端', place: css.cardBottom, lines: [72, 48, 60] },
]

/**
 * What the picture shows between the bars: a few cards, for show, and the buttons of the window.
 * @param isNew - Nobody has put anything on the canvas yet, so its one card offers what a new card does.
 */
export function BarPicture({ isNew, kinds }: { readonly isNew: boolean; readonly kinds: readonly string[] }) {
  return <div className={css.scene} aria-hidden="true">
    <span className={css.lights}><i /><i /><i /></span>
    {isNew && <div className={`${css.card} ${css.newCard}`}>
      <header>新页签</header>
      <div className={css.grid}>{kinds.map(glyph => <span key={glyph}><Icon name={glyph} size={16} /></span>)}</div>
    </div>}
    {!isNew && cards.map(({ name, place, lines }) => <div key={name} className={`${css.card} ${place}`}>
      <header>{name}</header>
      {lines.map((width, line) => <u key={line} style={{ width: width + '%' }} />)}
    </div>)}
  </div>
}
