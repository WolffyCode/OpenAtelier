// @vitest-environment jsdom
/** The panel survives a plugin's tab: a name outside the icon table draws the warning, a row that throws breaks alone. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CanvasId } from '@openatelier/canvas/types'
import type { SearchItem, SearchProvider } from '../src/contract.ts'
import { SearchModel } from '../src/client/search-model.ts'
import { SearchPanel, type SearchCanvasLabel } from '../src/client/SearchPanel.tsx'

afterEach(cleanup)

const item = (id: string, title: string): SearchItem => ({ id, keys: { title } })

function tab(id: string, order: number, items: readonly SearchItem[], row: SearchProvider['row']): SearchProvider {
  const candidates = createSnapshotStore(items)
  return {
    id, order, tab: () => id, placeholder: () => id, candidates: () => candidates, recent: () => items, row,
    openTargets: () => [], open: () => undefined, describeOpen: () => ({ icon: 'general/search', text: 'open' }), emptyHint: () => undefined,
  }
}

function Panel({ model }: { readonly model: SearchModel }) {
  const view = useSyncExternalStore(listener => model.view.subscribe(listener), () => model.view.getSnapshot())
  const label: SearchCanvasLabel = { name: 'Canvas 1', color: 'purple' }
  return <SearchPanel
    model={model}
    useView={select => select(view)}
    useCanvasLabel={select => select(label)}
    t={(key: string) => key}
  />
}

it('draws a plugin\'s unknown icon as the warning and a row that throws as a warning row, the rest of the panel going on', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const model = new SearchModel({
    canvas: createSnapshotStore('c1' as CanvasId),
    storage: { getItem: () => null, setItem: () => {} },
    describePlace: () => ({ glyph: 'g-chat', name: '', where: '', state: '' }),
    chooserCopy: () => ({ head: '', sub: '' }),
  })
  model.register(tab('plugin', 500, [item('p1', 'Strange icon'), item('p2', 'Broken row'), item('p3', 'Fine row')], (row) => {
    if (row.id === 'p2') throw new Error('plugin bug')
    return { icon: (row.id === 'p1' ? 'nowhere/icon' : 'g-note') as never }
  }))
  model.register(tab('cards', 400, [item('k1', 'A card')], () => ({ icon: 'g-note' })))
  model.showTab('plugin')
  model.open()
  render(<Panel model={model} />)
  expect(screen.getByText('Fine row')).toBeTruthy()
  const strange = document.querySelector('[data-oa-search-row="p1"] svg')
  const warning = document.querySelector('[data-oa-search-row-failed] svg')
  expect(strange?.outerHTML).toBe(warning?.outerHTML)
  expect(screen.getByText('Broken row').closest('[data-oa-search-row-failed]')).toBeTruthy()
  expect(quiet).toHaveBeenCalled()
  quiet.mockRestore()
})
