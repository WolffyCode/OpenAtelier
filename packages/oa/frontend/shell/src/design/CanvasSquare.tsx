import type { CSSProperties } from 'react'
import { projectColorVar, type ProjectColorName } from '@openatelier/frontend-ui-base'
import { Icon } from '@openatelier/frontend-ui-react'

/** In a picture, and in a list. */
const sizes = { chip: { side: 16, radius: 4, icon: 10 }, row: { side: 20, radius: 5, icon: 13 } }

/** The color of a canvas, drawn like the button of the canvases on the bars. */
export function CanvasSquare({ color, size }: { readonly color: ProjectColorName; readonly size: keyof typeof sizes }) {
  const { side, radius, icon } = sizes[size]
  const style = { '--oa-square-color': projectColorVar(color), '--side': side + 'px', '--radius': radius + 'px' } as CSSProperties
  return <span className="oa-swatch" style={style} aria-hidden="true"><Icon name="canvas-default" size={icon} /></span>
}
