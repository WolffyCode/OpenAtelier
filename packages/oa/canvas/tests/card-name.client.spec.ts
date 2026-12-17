/** A card's name (卡片实现规格 8.1): the first tab not a grid,「名字 等 N 个」with more such tabs,「空白卡 N」with only grids. */
import { expect, it } from 'vitest'
import { cardName } from '../src/client/card-name.ts'
import { GRID_KIND } from '../src/client/grid-kind.ts'

const copy = { many: (name: string, count: number) => `${name} 等 ${count} 个`, blank: (n: number) => `空白卡 ${n}` }
const tab = (id: string, kind: string, title: string) => ({ id: id as never, kind, title })

it('takes the first tab that is not a grid, and counts only the tabs that are not grids', () => {
  expect(cardName([tab('a', 'chat', '修登录被踢出')], 1, copy)).toEqual({ name: '修登录被踢出', namedBy: 'a' })
  expect(cardName([tab('g', GRID_KIND, '新页签'), tab('b', 'chat', '新会话')], 2, copy)).toEqual({ name: '新会话', namedBy: 'b' })
  expect(cardName([tab('d', 'doc', 'Draft'), tab('g', GRID_KIND, '新页签')], 2, copy)).toEqual({ name: 'Draft', namedBy: 'd' })
  expect(cardName([tab('d', 'doc', 'Draft'), tab('g', GRID_KIND, '新页签'), tab('b', 'chat', '新会话')], 2, copy))
    .toEqual({ name: 'Draft 等 2 个', namedBy: 'd' })
})

it('calls a card of grids only by its place', () => {
  expect(cardName([tab('g', GRID_KIND, '新页签')], 3, copy)).toEqual({ name: '空白卡 3', namedBy: undefined })
})
