import { aboutPage, pluginsPage, points } from '@openatelier/contracts-plugin'
import type {
  Dispose, FoldedRows, Registered, SettingsPage, SettingsPanel, Surfaces, ViewFailure,
} from '@openatelier/frontend-plugin-kernel'
import { element as el, installStyle, toast } from '@openatelier/frontend-ui-base'
import { settingsManifest } from '../../manifest.ts'
import { settingsRows } from '../model/rows.ts'
import type { Repairs } from '../model/repairs.ts'
import { mountQuit, quits, type QuitHost } from './quit.ts'
import { mountFailedPage, mountRepair, type ReloadHost } from './repair.ts'
import { mountRescue } from './rescue.ts'
import { settingsStyles } from './styles.ts'

interface Mounted { dispose(): void }
export interface SettingsHost extends QuitHost, ReloadHost {
  folded: FoldedRows
  surfaces: Surfaces
  repairs: Repairs
}

/**
 * The settings, whoever draws them. The panel is another plugin's: it can fail or belong to the user. This layer
 * then shows the way back to the official one and the way to quit.
 * @param start - The page that opens first. The first page without it.
 * @returns A signal that ends with the layer.
 */
export function openSettings(host: SettingsHost, start: string | undefined) {
  const { surfaces, repairs } = host
  const listeners = new Set<() => void>()
  /** Panels that threw while they were drawn. Trying them again on every change would throw again. */
  const refused = new Map<Registered, ViewFailure>()
  let panel: { item: Registered | undefined; view: Mounted } | undefined

  const shade = el('div', 'oa-settings-shade')
  const owner = el('b')
  const official = el('button', '', '改用官方设置')
  const quit = el('button', '', '退出…')
  const problem = el('small')
  const strip = el('div', 'oa-settings-owner', owner, problem, official, quit)
  strip.hidden = true
  strip.dataset.oaPluginSettings = ''
  const box = el('div', 'oa-settings-layer', shade, strip)
  const layer = surfaces.layer(points.settings, box)
  const place = box.parentNode
  const removeStyle = installStyle(settingsStyles)
  shade.onclick = layer.close
  official.onclick = (event) => {
    surfaces.retry(settingsManifest.id)
    void repairs.prefer(event, points.settingsView, settingsManifest.id)
  }
  quits(quit, host)

  function broken(id: string) {
    return surfaces.broken().find(({ manifest }) => manifest.contributes.some(item => item.id === id))
  }
  const registered = (id: string) => surfaces.at(points.settings).find(({ contribution }) => contribution.id === id)
  const rows = () => settingsRows(surfaces.at(points.settings), [...surfaces.broken(), ...surfaces.starting()])

  /** Keep one page filled while its plugin stops and starts. */
  function mountPage(root: HTMLElement, id: string, frame: Omit<SettingsPage, 'pageOf' | 'subscribe'>, open: (id: string) => void) {
    const page: Omit<SettingsPage, 'failed'> = {
      ...frame,
      pageOf(owner) {
        const row = rows().find(item => item.owner === owner)
        return row && (() => open(row.id))
      },
      subscribe(update) {
        listeners.add(update)
        return () => { listeners.delete(update) }
      },
    }
    let source: Registered | string | undefined
    let view: Mounted | undefined
    let isGone = false
    function replace(next: typeof source, mount: () => Mounted) {
      if (view && next === source) return
      view?.dispose()
      source = next
      view = undefined
      view = mount()
    }
    function mountFailed(reason: ViewFailure): Mounted {
      const failure = mountFailedPage(root, reason, host, () => {
        source = undefined
        draw()
      })
      if (id !== aboutPage) return failure
      // No other page of the settings offers to quit.
      const quit = mountQuit(root, host)
      return {
        dispose() {
          failure.dispose()
          quit.dispose()
        },
      }
    }
    function mountItem(item: Registered): Mounted {
      function failed(reason: ViewFailure) {
        if (isGone || source !== item) return
        view?.dispose()
        view = mountFailed(reason)
      }
      try { return surfaces.mount(root, item, { page: { ...page, failed } }) } catch (error) {
        reportError(error)
        return mountFailed('broken')
      }
    }
    /** The panel hears of the same change and may already have left this page for another. */
    function draw() {
      if (isGone) return
      const item = registered(id)
      if (item) return replace(item, () => mountItem(item))
      const record = broken(id)
      if (record) replace('broken ' + record.enabled, () => mountRepair(root, record, host))
    }
    listeners.add(draw)
    draw()
    return {
      dispose() {
        isGone = true
        listeners.delete(draw)
        view?.dispose()
      },
    }
  }

  const settings: Omit<SettingsPanel, 'failed'> = {
    ...(start !== undefined && { start }),
    home: () => rows().some(row => row.id === pluginsPage) ? pluginsPage : aboutPage,
    rows,
    subscribe(update) {
      listeners.add(update)
      return () => { listeners.delete(update) }
    },
    watchMark(id, show) {
      let source: Registered | undefined
      let stop: Dispose | undefined
      /** A plugin that starts again registers anew. */
      function follow() {
        const item = registered(id)
        if (item === source) return
        stop?.()
        source = item
        show(undefined)
        stop = item?.mark?.(show)
      }
      listeners.add(follow)
      follow()
      return () => {
        listeners.delete(follow)
        stop?.()
      }
    },
    mount: mountPage,
    close: layer.close,
    folded: host.folded,
  }

  function drawStrip(item: Registered | undefined) {
    const record = item?.plugin.record
    strip.hidden = record?.kind !== 'user'
    owner.textContent = record ? '这是「' + record.manifest.name + '」提供的设置' : ''
    official.disabled = !repairs.isReady
    problem.textContent = repairs.problem
  }

  function rescue() {
    const broken = surfaces.broken().filter(({ kind }) => kind === 'official')
    const undrawn = [...refused].map(([{ plugin: { record } }, reason]) => ({ record, reason }))
      .filter(({ record }) => record.kind === 'official')
    return mountRescue(box, { broken, undrawn }, host, {
      close: layer.close,
      again() {
        refused.clear()
        draw()
      },
    })
  }

  /** Draw without a panel that could not be drawn. */
  function refuse(item: Registered, reason: ViewFailure) {
    if (layer.signal.aborted) return
    refused.set(item, reason)
    const { kind, manifest } = item.plugin.record
    if (kind === 'user') toast('「' + manifest.name + '」的设置没打开，已换回官方的')
    draw()
  }

  function draw() {
    const item = surfaces.at(points.settingsView).find(candidate => !refused.has(candidate))
    drawStrip(item)
    if (item && panel?.item === item) {
      for (const listener of [...listeners]) listener()
      return
    }
    panel?.view.dispose()
    panel = undefined
    if (!item) {
      panel = { item, view: rescue() }
      return
    }
    try {
      panel = { item, view: surfaces.mount(box, item, { settings: { ...settings, failed: reason => refuse(item, reason) } }) }
    } catch (error) {
      reportError(error)
      refuse(item, 'broken')
    }
  }

  const stops = [surfaces.subscribe(draw), repairs.subscribe(() => drawStrip(panel?.item))]
  /** The window takes the layer away at once. It comes back to shrink into the gear, without taking anything any more. */
  async function leave(place: ParentNode) {
    box.inert = true
    box.dataset.leaving = ''
    place.append(box)
    // What turns inside the page never finishes. Only the shade and the panel itself are waited for.
    const leaving = [shade, box.querySelector('[data-oa-settings-frame]')].flatMap(part => part?.getAnimations() ?? [])
    await Promise.allSettled(leaving.map(animation => animation.finished))
    box.remove()
    removeStyle()
  }
  layer.signal.addEventListener('abort', () => {
    for (const stop of stops) stop()
    queueMicrotask(() => {
      // Its content stays while it can be seen, and ends with it.
      const isShown = place?.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!isShown) removeStyle()
      void (isShown ? leave(place) : Promise.resolve()).then(() => panel?.view.dispose())
    })
  }, { once: true })
  draw()
  return layer.signal
}
