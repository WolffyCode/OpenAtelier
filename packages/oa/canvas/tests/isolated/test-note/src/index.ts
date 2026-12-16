/** Isolated sample: one package with two kinds that does not know the chat component. */
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'

export interface NoteState { readonly text: string }
export interface SketchState { readonly strokes: number }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    'openatelier.test-note': NoteState
    'openatelier.test-sketch': SketchState
  }
}

const note: CanvasComponentType<'openatelier.test-note'> = {
  implementation: '@openatelier/test-note#note', kind: 'openatelier.test-note', label: () => 'Note', icon: 'note',
  color: 'tools', defaultSize: { w: 300, h: 200 }, host: 'client', multiple: true,
  state: z.object({ text: z.string() }), create: { order: 90, initial: () => ({ text: '' }) },
}
const sketch: CanvasComponentType<'openatelier.test-sketch'> = {
  implementation: '@openatelier/test-note#sketch', kind: 'openatelier.test-sketch', label: () => 'Sketch', icon: 'sketch',
  color: 'tools', defaultSize: { w: 300, h: 200 }, host: 'client', multiple: false,
  state: z.object({ strokes: z.number() }),
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.canvas.registerType(note))
  ctx.effect(() => ctx.canvas.registerType(sketch))
  void ctx.canvas.createCard({ first: { kind: 'openatelier.test-note', mode: 'state', state: { text: 'a' } }, userInitiated: false })
}
