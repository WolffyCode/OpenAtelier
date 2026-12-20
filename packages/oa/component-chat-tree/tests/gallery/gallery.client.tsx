/**
 * The tree's gallery page (tree-gallery.e2e.ts builds it in memory): the real tab body over a model made with
 * createTreeModel from test data, under the shell's dark tokens and the 「发版准备」 canvas's purple, so the states the
 * window cannot hold still (a detail card at rest, the first load, the backend gone) can be shot and laid beside the
 * draft. The scene comes from `window.__TREE_SCENE__`, set before the page loads; the page publishes
 * `window.oaTreeGallery` once drawn.
 */
// The shell's base sheet, for the fonts every portal (the project tip) reads off the page, as in the window.
import '../../../../client/ui-theme/src/styles/base.css'
import { createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createTreeModel, type Catalog, type Ports, type TreeModel, type TreeState } from '@openatelier/chat-tree-model'
import { CARD_HEAD_HEIGHT } from '../../../canvas/src/layout/world.ts'
import { writeAccent } from '../../../shell/src/client/accent.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { ChatTreeTab } from '../../src/client/view/ChatTreeTab.tsx'
import { zh } from '../../src/client/view/locales.ts'
import { GALLERY_SCENES, type GalleryScene } from './scenes.client.ts'

declare global {
  interface Window {
    __TREE_SCENE__?: string
    oaTreeGallery?: { readonly scene: string; readonly rowCount: () => number; readonly rowTypes: () => readonly string[] }
  }
}


function constant<T>(value: T) {
  return { getSnapshot: () => value, subscribe: () => () => {} }
}

/** The dictionary as the locale service writes it: `{name}` replaced by its value. */
function translate(key: string, params?: Record<string, unknown>): string {
  const template = (zh as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_whole, name: string) => {
    const value = params?.[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  })
}

/** A catalog the page can change once, as the backend going away after the list was read (图 19). */
function changingCatalog(first: Catalog) {
  let current = first
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    change: (next: Catalog) => {
      current = next
      for (const listener of listeners) listener()
    },
  }
}

function portsOf(catalog: ReturnType<typeof changingCatalog>, state: TreeState): Ports {
  return {
    catalog,
    state: constant(state),
    pluginActions: () => [],
    shortcut: () => undefined,
    save: () => Promise.resolve({ ok: true }),
    run: () => Promise.resolve({ ok: true }),
    onFirstSend: () => () => {},
  }
}

function sceneNamed(name: string | undefined): GalleryScene {
  const scene = GALLERY_SCENES.find(each => each.name === name)
  if (scene === undefined) throw new Error(`no gallery scene ${String(name)}`)
  return scene
}

function SceneCard({ scene, model }: { readonly scene: GalleryScene; readonly model: TreeModel }): ReactNode {
  const registry = { treeFor: () => model, bind: () => () => {}, dispose: () => {} }
  const info = {
    component: { id: `gallery-${scene.name}`, cardId: 'gallery-card', kind: 'openatelier.chat-tree', hostId: undefined, state: scene.state },
    actions: {},
  }
  const props = {
    useComponentInfo: () => info,
    renderSlot: () => null,
    t: translate,
    registry,
    shortcutCatalog: constant([]),
  } as unknown as Parameters<typeof ChatTreeTab>[0]
  const style = {
    position: 'absolute', left: scene.at.x, top: scene.at.y + CARD_HEAD_HEIGHT,
    width: scene.size.w, height: scene.size.h - CARD_HEAD_HEIGHT,
    background: 'var(--dsw-alias-bg-layer-1)',
  } as const
  return <div data-oa-card="" data-gallery-scene={scene.name} style={style}>{createElement(ChatTreeTab, props)}</div>
}

function start(): void {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modes.dark)
  writeAccent(document.body, 'purple')
  const scene = sceneNamed(window.__TREE_SCENE__)
  const root = document.getElementById('root')
  if (root === null) throw new Error('no root')
  const catalog = changingCatalog(scene.catalog)
  const model = createTreeModel(portsOf(catalog, scene.state))
  createRoot(root).render(<SceneCard scene={scene} model={model} />)
  requestAnimationFrame(() => {
    if (scene.then !== undefined) catalog.change(scene.then)
    window.oaTreeGallery = {
      scene: scene.name,
      rowCount: () => model.getSnapshot().rowCount,
      rowTypes: () => model.rows(0, model.getSnapshot().rowCount).map(row => row.type),
    }
  })
}

start()
