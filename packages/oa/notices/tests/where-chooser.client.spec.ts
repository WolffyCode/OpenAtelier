/** How 「去哪一张」 writes where each card is (S11 2.10). */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace, PlaceDescription } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import { zh } from '../src/client/ui/locales.ts'
import { whereChoices } from '../src/client/ui/where-chooser.ts'

type Key = keyof typeof zh
const t = (key: Key, values: Record<string, unknown> = {}) => zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))

const SHOWN = brandString<CanvasId>('c1')
const CANVASES: readonly CanvasSummary[] = [{ id: SHOWN, name: '登录重构', color: 'purple', isDefault: true, cardCount: 3, mode: 'free' }]
const at = (card: string): ContentPlace => ({ canvasId: SHOWN, cardId: card as never, componentId: `${card}-tab` as never })
const described = (side: PlaceDescription['side'], index: number, count: number): PlaceDescription => ({
  glyph: 'github/comment', name: { tab: '修登录被踢出' }, side, sideOfTabs: { index, count }, state: 'seen',
})

it('writes only the side for a card with one tab, and the side with which tab for a card of several', () => {
  const descriptions: Record<string, PlaceDescription> = {
    'only-tab': described('center', 1, 1),
    'two-tab': described('left', 2, 2),
  }
  const choices = whereChoices({
    places: [at('only'), at('two')], describe: place => descriptions[place.componentId], canvases: CANVASES, shown: SHOWN,
  }, t as never)
  expect(choices.groups[0]?.rows.map(row => row.where)).toEqual(['正中', '左边 · 第 2 个页签'])
})
