/** Client typecheck fails on an unused directive if a canvas color accepts CSS again. */
import { CanvasSquare } from '@openatelier/ui-brand/client/canvas-square'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { PlaceChoiceGroup } from '../src/client/place-chooser.tsx'

export function canvasColorNegatives(): void {
  const css = projectColorVar('teal')
  // @ts-expect-error A chooser carries a name until its square draws it.
  const canvas: PlaceChoiceGroup['canvas'] = { name: 'Canvas 1', color: css }
  void canvas
  // @ts-expect-error A square cannot take a CSS variable as a color name.
  CanvasSquare({ color: css, size: 'chip' })
  // @ts-expect-error A CSS value cannot be converted a second time.
  projectColorVar(css)
}
