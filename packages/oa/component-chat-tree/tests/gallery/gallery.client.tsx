/**
 * The tree's gallery page (tree-gallery.e2e.ts builds it in memory): the real tab's tree over a model made with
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
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { CARD_HEAD_HEIGHT } from '../../../canvas/src/layout/world.ts'
import { writeCanvasTone } from '../../../shell/src/client/canvas-tone.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { TreeView, type TreeViewProps } from '../../src/client/view/ChatTreeTab.tsx'
import { zh } from '../../src/client/view/locales.ts'
import { GALLERY_SCENES, sessionId, type GalleryScene } from './scenes.client.ts'
import { directoryExample } from './directory.client.ts'

declare global {
  interface Window {
    __TREE_SCENE__?: string
    oaTreeGallery?: {
      readonly scene: string
      readonly sort: () => string
      readonly rowCount: () => number
      readonly rowTypes: () => readonly string[]
    }
  }
}


/** The gallery has no canvas: a conversation opens nowhere. */
const NO_LINKS: TreeViewProps['links'] = { point: () => {}, destinationOf: () => undefined, cards: () => [] }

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

function portsOf(catalog: ReturnType<typeof changingCatalog>, state: TreeState, scene: string): Ports {
  let failDetach = scene === '30b-重试'
  return {
    catalog,
    state: constant(state),
    pluginActions: () => [],
    save: () => Promise.resolve({ ok: true }),
    runningWork: () => ['这一轮回复', '子 agent 1 个'],
    run: async (effect) => {
      if (effect.type === 'detach') {
        const current = catalog.getSnapshot()
        const sessions = current.sessions.map(item => item.id !== effect.id ? item
          : { ...item, status: { ...item.status, running: false } })
        if (failDetach) {
          failDetach = false
          catalog.change({ ...current, sessions })
          return { ok: false, code: 'actionFailed', reason: '后台没回应' }
        }
        catalog.change({ ...current,
          sessions: sessions.map(item => item.id === effect.id
            ? { ...item, detached: { parent: effect.parent, at: Date.now() }, lastPromptAt: Date.now() } : item),
          edges: current.edges.filter(edge => !('child' in edge) || edge.child !== effect.id),
        })
        return { ok: true, changed: [effect.id] }
      }
      if (scene === '30d-归档' && effect.type === 'archive') {
        const current = catalog.getSnapshot()
        catalog.change({ ...current,
          sessions: current.sessions.map(item => effect.ids.includes(item.id) ? { ...item, archived: true, archivedAt: Date.now() } : item),
        })
        return { ok: true, changed: effect.ids }
      }
      if (scene !== '11-选择' || effect.type !== 'archive') return { ok: true }
      const [first, ...failed] = effect.ids
      if (!first) throw new Error('Expected an archive selection')
      const current = catalog.getSnapshot()
      catalog.change({
        ...current, archiveOrder: [first, ...current.archiveOrder],
        sessions: current.sessions.map(session => session.id === first ? { ...session, archived: true, archivedAt: Date.now() } : session),
      })
      return { ok: false, code: 'actionFailed', changed: [first], failed }
    },
    onFirstSend: () => () => {},
  }
}

function sceneNamed(name: string | undefined): GalleryScene {
  const scene = GALLERY_SCENES.find(each => each.name === name)
  if (scene === undefined) throw new Error(`no gallery scene ${String(name)}`)
  return scene
}

function SceneCard({ scene, model }: { readonly scene: GalleryScene; readonly model: TreeModel }): ReactNode {
  const props: TreeViewProps = {
    model, links: NO_LINKS, t: translate, shortcutCatalog: constant([]), pickFolder: () => Promise.resolve(undefined),
    renderSlot: (name, owner) => {
      if (name !== 'sidebar.session.row.trailing' || !scene.name.startsWith('18-')) return null
      if (!('sessionId' in owner) || String(owner.sessionId) !== sessionId('rate')) return null
      return (
        <span data-plugin-badge="" style={{
          flex: 'none', height: 16, padding: '0 6px', borderRadius: 8, background: 'var(--v-wash-2)',
          color: 'var(--v-fg-muted)', font: '500 10.5px/16px var(--v-font-code)',
        }}>LIN-57</span>
      )
    },
  }
  const style = {
    position: 'absolute', left: scene.at.x, top: scene.at.y + CARD_HEAD_HEIGHT,
    width: scene.size.w, height: scene.size.h - CARD_HEAD_HEIGHT,
    background: 'var(--dsw-alias-bg-layer-1)',
  } as const
  return <div data-oa-card="" data-gallery-scene={scene.name} style={style}>{createElement(TreeView, props)}</div>
}

async function start(): Promise<void> {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modes.dark)
  document.body.classList.add(V1_TOKENS_CLASS)
  writeCanvasTone(document.body, 'purple')
  const scene = sceneNamed(window.__TREE_SCENE__)
  const root = document.getElementById('root')
  if (root === null) throw new Error('no root')
  const catalog = changingCatalog(scene.catalog)
  const model = await directoryExample(createTreeModel(portsOf(catalog, scene.state, scene.name)), scene)
  createRoot(root).render(<SceneCard scene={scene} model={model} />)
  requestAnimationFrame(() => {
    if (scene.then !== undefined) catalog.change(scene.then)
    window.oaTreeGallery = {
      scene: scene.name,
      sort: () => model.getSnapshot().state.preferences.sort,
      rowCount: () => model.getSnapshot().rowCount,
      rowTypes: () => model.rows(0, model.getSnapshot().rowCount).map(row => row.type),
    }
  })
}

void start()
