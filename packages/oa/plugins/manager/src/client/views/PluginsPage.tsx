// Adapted from OpenAtelier 2.0 plugin-market PluginsPage (MIT, see NOTICE).
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { SettingsPage } from '@openatelier/frontend-plugin-kernel'
import { toast } from '@openatelier/frontend-ui-base'
import { mountReact, SettingsNotice } from '@openatelier/frontend-ui-react'
import { managerTabs } from '../../manifest.ts'
import { chooseFiles, collectFiles } from '../model/files.ts'
import { visiblePlugins } from '../model/index.ts'
import { blocked, type PluginControls } from './parts.ts'
import { PageBar } from './PageBar.tsx'
import { PluginDialog } from './PluginDialog.tsx'
import { InstalledList, MarketList } from './PluginLists.tsx'
import { PluginQuestion, type Review } from './PluginQuestion.tsx'
import css from './Plugins.module.css'

type Host = Omit<PluginControls, 'submit'>

function PluginsPage({ page, host, signal }: { page: SettingsPage; host: Host; signal: AbortSignal }) {
  const { model } = host
  const [, update] = useReducer((n: number) => n + 1, 0)
  const [opened, open] = useState<string>()
  const [review, ask] = useState<Review>()
  const [reading, setReading] = useState(false)
  const attempt = useRef(0)
  const cancel = useCallback(() => ask(undefined), [])
  const close = useCallback(() => {
    attempt.current++
    setReading(false)
    ask(undefined)
    open(undefined)
  }, [])
  useLayoutEffect(() => {
    const stops = [model.subscribe(update), page.subscribe(update), page.onShow(() => { close(); update() })]
    void model.refresh()
    return () => { for (const stop of stops) stop() }
  }, [model, page, close])

  const market = page.current() === managerTabs.market
  const { catalog } = model
  const installed = catalog ? visiblePlugins(catalog, 'installed') : []
  const rows = market && catalog ? visiblePlugins(catalog, 'market') : installed
  const item = opened ? rows.find(p => p.manifest.id === opened) : undefined
  const checked = review?.selection?.item ?? item
  const stale = review && (model.readOnly || review.revision !== catalog?.revision || !checked ||
    checked.manifest.id !== review.item.manifest.id || checked.digest !== review.item.digest)
  useEffect(() => {
    if (stale) {
      cancel()
      toast('插件目录已改变，请重新核对')
    }
    if (opened && !item) close()
  }, [stale, opened, item, close, cancel])

  const controls: PluginControls = {
    ...host,
    submit(event, plugin, request) {
      if (signal.aborted || blocked(host) || reading) return
      // Management verifies this click during dispatch, before even the first await.
      const result = model.apply(event, plugin, request)
      const local = request.job === 'install' && request.selection
      cancel()
      void result.then((ok) => {
        if (!ok || signal.aborted) return
        if (local) page.show(managerTabs.installed)
        if (request.job === 'uninstall') {
          close()
          toast('插件已卸载，原始文件已保留')
        } else if (request.job === 'install') toast('插件已安装，启用后生效')
      })
    },
  }

  function choose(folder: boolean) {
    if (blocked(host) || reading) return
    const ticket = ++attempt.current
    const active = () => !signal.aborted && ticket === attempt.current
    chooseFiles(folder, signal, async (files) => {
      if (!active()) return
      setReading(true)
      try {
        const { bundle, source } = await collectFiles(files, folder)
        if (!active()) return
        const selection = await model.inspect(bundle)
        if (active() && !blocked(host)) {
          ask({ item: selection.item, job: 'install', revision: selection.revision, source, selection })
        }
      } catch (error) {
        if (active()) toast(error instanceof Error ? error.message : '无法核对本机插件。')
      } finally {
        if (active()) setReading(false)
      }
    })
  }

  return <div data-oa-plugin-settings="">
    <div className={css.page} data-offline={!model.available ? '' : undefined} inert={!!item || !!review}>
      <PageBar pageId={market ? managerTabs.market : managerTabs.installed} openPage={page.show} count={installed.length}
        controls={controls} reading={reading} choose={choose} />
      {model.error && <SettingsNotice title={model.error} text="" />}
      {!catalog && !model.error && <p role="status">正在读取本机插件目录…</p>}
      {catalog && market && <MarketList plugins={rows} controls={controls} open={open} />}
      {catalog && !market && <InstalledList plugins={rows} controls={controls} open={open}
        goToMarket={() => page.show(managerTabs.market)} />}
    </div>
    {item && catalog && <div inert={!!review}>
      <PluginDialog key={item.manifest.id} plugin={item} controls={controls} close={close}
        ask={job => ask({ item, revision: catalog.revision, job })} />
    </div>}
    {review && checked && !stale && <PluginQuestion controls={controls} review={{ ...review, item: checked }} cancel={cancel} />}
  </div>
}

export function mount(root: HTMLElement, page: SettingsPage, host: Host) {
  const life = new AbortController()
  const unmount = mountReact(root, <PluginsPage page={page} host={host} signal={life.signal} />, () => page.failed('broken'))
  return () => {
    life.abort()
    unmount()
  }
}
