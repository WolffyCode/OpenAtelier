// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MarkdownText } from '../src/client/markdown/MarkdownText.tsx'
import { chartKinds, columnKind, tableChart } from '../src/client/markdown/table-data.ts'
import { markdownLabels } from './labels.client.ts'

const table = {
  grid: 'All borders', rows: 'Row lines only', bar: 'Bar chart', line: 'Line chart', pie: 'Pie chart', other: 'Other', copy: 'Copy', copied: 'Copied',
}
const labels = { ...markdownLabels, table }
const SPEED = '| 节点数 | 藏 DOM | 数据层 | 快了 |\n|---|---|---|---|\n| 1,000 | 8 毫秒 | 1 毫秒 | 8 倍 |\n| 5,000 | 41 毫秒 | 5 毫秒 | 8.2 倍 |'
const SHARE = '| 哪一步 | 用时 |\n|---|---|\n| 算命中 | 4 毫秒 |\n| 找上级 | 3 毫秒 |\n| 重排 | 2 毫秒 |\n| 画高亮 | 1 毫秒 |'

beforeEach(() => { vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600) })
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const looks = (container: HTMLElement) => [...container.querySelectorAll('[data-table-look]')].map(node => node.getAttribute('data-table-look'))
const press = (name: string) => { fireEvent.click(screen.getAllByRole('button', { name })[0]!) }

describe('a Markdown table', () => {
  it('is ruled on every side until the user picks row lines, which every table then has', () => {
    const { container, unmount } = render(<><MarkdownText text={SPEED} labels={labels} /><MarkdownText text={SHARE} labels={labels} /></>)
    expect(looks(container)).toEqual(['grid', 'grid'])
    press('Row lines only')
    expect(looks(container)).toEqual(['rows', 'rows'])
    unmount()
    const later = render(<MarkdownText text={SHARE} labels={labels} />)
    expect(looks(later.container)).toEqual(['rows'])
    press('All borders')
    expect(looks(later.container)).toEqual(['grid'])
  })

  it('puts numbers to the right and draws the columns that share a unit', () => {
    const { container } = render(<MarkdownText text={SPEED} labels={labels} />)
    expect([...container.querySelectorAll('td')].every(cell => cell.className === 'md-cell-number')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Pie chart' })).toBeNull()
    press('Bar chart')
    expect(container.querySelector('table')).toBeNull()
    expect(container.querySelectorAll('[data-table-chart="bar"] path')).toHaveLength(4)
    press('Line chart')
    expect(container.querySelectorAll('[data-table-chart="line"] circle')).toHaveLength(4)
    press('All borders')
    expect(container.querySelector('table')).not.toBeNull()
  })

  it('draws a single column as a pie, the small slices as one', () => {
    const { container } = render(<MarkdownText text={SHARE} labels={labels} />)
    press('Pie chart')
    const chart = container.querySelector<HTMLElement>('[data-table-chart="pie"]')!
    expect(chart.querySelectorAll('svg path')).toHaveLength(4)
    expect(within(chart).getByText('40%')).toBeTruthy()
  })

  const chartOf = (head: string, rows: readonly string[]) => {
    const { container } = render(<MarkdownText text={[head, '|---|---|', ...rows].join('\n')} labels={labels} />)
    const words = () => [...container.querySelectorAll('[data-table-chart] text')].map(node => node.textContent)
    return { container, words }
  }

  it('names every few rows where the names would run together, and offers no bars for a long table', () => {
    const rows = (count: number) => Array.from({ length: count }, (_, row) => `| commit ${row} | ${row + 1} 秒 |`)
    const long = chartOf('| 提交 | 用时 |', rows(40))
    press('Bar chart')
    const names = long.words().filter(word => word?.startsWith('commit'))
    expect(names.slice(0, 2)).toEqual(['commit 0', 'commit 6'])
    expect([...long.container.querySelectorAll('path')].every(path => !/[A-Z]-/u.test(path.getAttribute('d') ?? ''))).toBe(true)
    cleanup()
    const longer = chartOf('| 提交 | 用时 |', rows(41))
    expect(screen.queryByRole('button', { name: 'Bar chart' })).toBeNull()
    press('Line chart')
    expect(longer.container.querySelectorAll('circle')).toHaveLength(41)
  })

  it('cuts a long row name short under the plot', () => {
    const { words } = chartOf('| 文件 | 行 |', ['| packages/client/ui-tree/src/tree-model.ts | 12 行 |', '| b.ts | 3 行 |'])
    press('Bar chart')
    expect(words()).toContain('packages/clie…')
    expect(words()).toContain('b.ts')
  })

  it('writes small and large numbers in full, and no digits that adding up made', () => {
    const { words } = chartOf('| 步骤 | 用时 |', ['| a | 0.0005 秒 |', '| b | 0.001 秒 |'])
    press('Bar chart')
    expect(words()).toEqual(expect.arrayContaining(['0', '0.0005', '0.001']))
    cleanup()
    const bytes = chartOf('| 库 | 大小 |', ['| a | 1,234,567,890,123 B |', '| b | 2 B |'])
    press('Bar chart')
    expect(bytes.words()).toContain('1,234,567,890,123')
    cleanup()
    const pie = chartOf('| 步骤 | 用时 |', ['| a | 0.9 秒 |', '| b | 0.8 秒 |', '| c | 0.7 秒 |', '| d | 0.1 秒 |', '| e | 0.2 秒 |'])
    press('Pie chart')
    expect(pie.container.querySelector('dl')?.textContent).toContain('Other0.3 秒')
  })

  it('keeps rows of one name apart in a pie', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = chartOf('| 步骤 | 用时 |', ['| 重试 | 4 秒 |', '| 重试 | 2 秒 |', '| 完成 | 1 秒 |'])
    press('Pie chart')
    expect(container.querySelectorAll('[data-table-chart="pie"] path')).toHaveLength(3)
    expect(report).not.toHaveBeenCalled()
  })

  it('lets the heading of a table wider than its place move down it, as far as its last row', () => {
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(900)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(37)
    const { container } = render(<MarkdownText text={SPEED} labels={labels} />)
    expect(container.querySelector<HTMLElement>('.md-table')?.style.getPropertyValue('--dsl-table-head-travel')).toBe('363px')
  })

  it('has no actions while it is written, nor without words for them', () => {
    const view = render(<MarkdownText text={SPEED} labels={labels} streaming />)
    expect(screen.queryByRole('button')).toBeNull()
    view.rerender(<MarkdownText text={SPEED} labels={markdownLabels} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('copies its text, a tab between cells', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<MarkdownText text={'| a | `b` |\n|---|---|\n| 1 | **two** |'} labels={labels} />)
    press('Copy')
    expect(writeText).toHaveBeenCalledWith('a\tb\n1\ttwo')
    await screen.findByRole('button', { name: 'Copied' })
  })
})

describe('what a table holds', () => {
  it.each([
    [['1', '2.5', '—'], 'number'], [['9 毫秒', '-3%', '$1,200'], 'number'], [['✓', '✗', ''], 'mark'], [['1', 'two'], 'text'], [['', ''], 'text'],
  ])('reads %j as %s', (cells, kind) => { expect(columnKind(cells)).toBe(kind) })

  it('never puts two units in one chart, and draws nothing from words, one row or values under zero', () => {
    expect(tableChart(['n', 'ms', '%'], [['a', '1 ms', '5%'], ['b', '2 ms', '6%']])?.series.map(series => series.name)).toEqual(['ms'])
    expect(tableChart(['n', 'v'], [['a', 'x'], ['b', 'y']])).toBeUndefined()
    expect(tableChart(['n', 'v'], [['a', '1']])).toBeUndefined()
    expect(tableChart(['n', 'v'], [['a', '-1'], ['b', '2']])).toBeUndefined()
    expect(chartKinds(undefined)).toEqual([])
  })
})
