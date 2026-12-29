import { pluginIcon, type PluginRecord } from '@openatelier/contracts-plugin'
import { element as el, icon, menu, toast } from '@openatelier/frontend-ui-base'
import { category, description, filtered, pluginSource, visiblePlugins, verbs, type PluginTab, type Selection } from './plugin-settings.ts'
import { chooseFiles, collectFiles } from './plugin-import.ts'
import { pluginConfirmation, pluginDetail } from './plugin-detail.ts'
import { blocked, pluginButton, pluginTint, problem, retryButton, tile, toggle, type PluginControls } from './plugin-parts.ts'

type Controls = Omit<PluginControls, 'submit'>
type Host = Controls & { panel: HTMLElement; main: HTMLElement; content: HTMLElement; select(tab: PluginTab): void }

function pluginCard(item: PluginRecord, tab: PluginTab, open: () => void, controls: PluginControls) {
  const { manifest } = item
  const installed = tab === 'installed'
  const name = pluginButton(manifest.name, open, 'oa-market-open')
  name.title = manifest.name
  const title = el('h4', '', name)
  const error = problem(controls, item)
  const about = el('p', 'oa-market-about', error || description(item))
  if (error) about.dataset.tone = 'bad'
  const card = el('article', 'oa-market-card ' + (installed ? 'oa-market-installed' : 'oa-market-offered'))
  card.dataset.oaPluginCard = manifest.id
  card.dataset.state = item.state
  pluginTint(card, item)
  const pending = controls.model.pending
  if (installed) {
    card.toggleAttribute('data-dimmed', !item.enabled || !!error)
    const source = item.kind === 'official' ? '官方插件' : '用户插件'
    const kind = el('small', 'oa-market-kind', source + (manifest.author ? ' · ' + manifest.author : ''))
    const status = pending?.id === manifest.id ? '正在' + verbs[pending.job] + '…' : manifest.version
    const footer = el('footer', 'oa-market-bottom', el('span', '', status))
    if (error) footer.append(retryButton(controls, item))
    footer.append(el('span', 'oa-market-end', toggle(controls, item)))
    card.append(tile(item, 56), title, kind, about, footer)
  } else {
    const image = el('div', 'oa-market-cover', icon(pluginIcon(manifest).glyph, 24), el('span', 'oa-market-badge', category(item)))
    const mark = tile(item, 48)
    mark.classList.add('oa-market-overlapping')
    const text = el('div', 'oa-market-text', title, about)
    const meta = el('div', 'oa-market-meta', el('span', 'oa-market-author', el('span', '',
      manifest.author ?? pluginSource(item))))
    const action = el('span', 'oa-market-main')
    if (item.state === 'available') {
      const install = pluginButton('安装', open)
      install.dataset.soft = ''
      install.disabled = blocked(controls)
      action.append(install)
    } else action.append(el('span', 'oa-market-done', icon('actions/checked', 14), '已安装'))
    text.append(meta, el('div', 'oa-market-actions', action))
    card.append(image, mark, text)
  }
  return card
}

function heading(label: string, count: number) {
  return el('div', 'oa-section-heading', el('h3', '', label), el('small', '', count + ' 个'))
}

/** The two navigation rows and the segmented selector share a single list and a single source of truth. */
export function gallery(host: Host, first: PluginTab) {
  const { model, panel, content, main } = host
  const life = new AbortController()
  const { signal } = life
  let current: PluginTab = first
  let filter = ''
  let opened: string | undefined
  let expanded = false
  let reading = false
  let selection: (Selection & { source: string }) | undefined
  let attempt = 0
  let overlay: HTMLElement | undefined
  let question: { job: 'install' | 'uninstall'; revision: number; digest?: string } | undefined
  let origin: HTMLElement | undefined
  let limit = 0
  let frame = 0
  let observer: IntersectionObserver | undefined
  const tabs = el('div', 'oa-gallery-tabs')
  tabs.setAttribute('role', 'tablist')
  const checked = el('span', 'oa-gallery-checked')
  const refresh = pluginButton('刷新', () => void model.refresh(), 'oa-gallery-refresh')
  refresh.replaceChildren(icon('general/refresh'))
  refresh.title = '刷新本机插件目录'
  const add = pluginButton('添加', () => {
    const rect = add.getBoundingClientRect()
    add.setAttribute('aria-expanded', 'true')
    menu({ x: rect.left, y: rect.bottom + 4, onClose: () => add.setAttribute('aria-expanded', 'false'), items: [
      { label: '从文件安装…', run: () => choose(false) },
      { label: '用开发中的文件夹…', run: () => choose(true) },
    ] })
  }, 'oa-gallery-add')
  add.prepend(icon('general/add'))
  add.title = '选择本机插件文件或文件夹'
  add.setAttribute('aria-haspopup', 'menu')
  function choose(folder: boolean) {
    const ticket = ++attempt
    chooseFiles(folder, signal, async (files) => {
      if (signal.aborted || ticket !== attempt) return
      reading = true
      render()
      try {
        const { bundle, source } = await collectFiles(files, folder)
        if (signal.aborted || ticket !== attempt) return
        const review = await model.inspect(bundle)
        if (signal.aborted || ticket !== attempt || blocked(controls)) return
        origin = add
        selection = { ...review, source }
      } catch (error) {
        if (!signal.aborted && ticket === attempt) toast(error instanceof Error ? error.message : '无法核对本机插件。')
      } finally {
        if (ticket === attempt) {
          reading = false
          render()
        }
      }
    })
  }
  const bar = el('div', 'oa-gallery-bar', tabs, checked, refresh, add)
  const input = el('input')
  input.type = 'search'
  const order = el('select', 'oa-name-field oa-market-order')
  order.setAttribute('aria-label', '排序')
  order.add(new Option('推荐顺序', 'default'))
  order.add(new Option('按名称', 'name'))
  const finder = el('div', 'oa-gallery-finder', el('label', '', icon('general/search', 16), input), order)
  const chips = el('div', 'oa-gallery-chips')
  chips.setAttribute('role', 'radiogroup')
  const message = el('div', 'oa-market-note')
  message.setAttribute('role', 'status')
  const results = el('div')
  const page = el('div', 'oa-market-page', bar, message, finder, chips, results)
  page.dataset.oaPluginSettings = ''
  const foot = el('footer', 'oa-market-foot', el('span', '', '本机已安装插件和本机插件目录 · data/plugins/'))
  foot.title = '将插件清单和已核对的文件放在当前应用数据目录的 plugins 子目录中，再点刷新。'
  main.append(foot)
  content.append(page)
  const controls: PluginControls = {
    ...host,
    submit(event, item, request) {
      const local = selection
      question = undefined
      const intent = local && request.job === 'install' ? { job: 'install' as const, selection: local } : request
      const result = model.apply(event, item, intent)
      if (local) close()
      void result.then((ok) => {
        if (!ok || signal.aborted) return
        if (local) switchTab('installed')
        if (request.job === 'uninstall') {
          close()
          toast('插件已卸载，原始文件已保留')
        } else if (request.job === 'install') toast('插件已安装，启用后生效')
      })
    },
  }

  function close() {
    attempt++
    reading = false
    selection = undefined
    overlay?.remove()
    overlay = undefined
    panel.querySelectorAll<HTMLElement>(':scope > .oa-settings-main,:scope > .oa-settings-nav').forEach((n) => { n.inert = false })
    question = undefined
    opened = undefined
    if (origin?.isConnected) origin.focus({ preventScroll: true })
    origin = undefined
  }
  function cancel() {
    question = undefined
    drawDetail()
  }
  function drawDetail() {
    if (selection) {
      if (model.catalog?.revision !== selection.revision || model.readOnly || !model.available) {
        close()
        toast('插件目录已改变，请重新核对本机文件')
        return
      }
      if (overlay) return
      for (const node of panel.querySelectorAll<HTMLElement>(':scope > .oa-settings-main,:scope > .oa-settings-nav')) node.inert = true
      overlay = pluginConfirmation(selection.item, controls, 'install', close, selection.source)
      panel.append(overlay)
      overlay.querySelector('button')?.focus({ preventScroll: true })
      return
    }
    if (!opened || !model.catalog) return
    const item = model.catalog.plugins.find(record => record.manifest.id === opened && record.kind !== 'public')
    if (!item || (current === 'installed' && item.state === 'available')) return close()
    const previous = overlay?.querySelector('.oa-market-rest')?.scrollTop ?? 0
    const prior = document.activeElement
    const draft = overlay?.querySelector<HTMLInputElement>('input[type=number]')
    const preserve = draft && draft.defaultValue === String(item.priority) && !model.pending && !question
    const focus = prior instanceof HTMLElement ? prior.getAttribute('aria-label') : undefined
    overlay?.remove()
    if (question && (model.readOnly || question.revision !== model.catalog.revision || question.digest !== item.digest)) {
      question = undefined
      toast('插件目录已改变，请重新核对')
    }
    function ask(job: 'install' | 'uninstall') {
      question = { job, revision: model.catalog!.revision, digest: item!.digest }
      drawDetail()
    }
    overlay = pluginDetail(item, controls, expanded, (yes) => { expanded = yes }, close, ask)
    for (const node of panel.querySelectorAll<HTMLElement>(':scope > .oa-settings-main,:scope > .oa-settings-nav')) node.inert = true
    panel.append(overlay)
    const rest = overlay.querySelector<HTMLElement>('.oa-market-rest')!
    rest.scrollTop = previous
    if (preserve) {
      const field = rest.querySelector<HTMLInputElement>('input[type=number]')
      if (field) {
        field.value = draft.value
        field.dispatchEvent(new Event('input'))
      }
    }
    if (question) {
      overlay.querySelector<HTMLElement>('[role=dialog]')!.inert = true
      const confirm = pluginConfirmation(item, controls, question.job, cancel)
      overlay.append(confirm)
      confirm.querySelector('button')?.focus({ preventScroll: true })
    } else {
      const keep = focus && Array.from(overlay.querySelectorAll<HTMLElement>('[aria-label]'))
        .find(node => node.getAttribute('aria-label') === focus && !node.matches(':disabled'))
      const next = keep || overlay.querySelector('button')
      next?.focus({ preventScroll: true })
    }
  }
  window.addEventListener('keydown', (event) => {
    if (!overlay || event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (question) cancel()
      else close()
    } else if (event.key === 'Tab') {
      const choices = [...overlay.querySelectorAll<HTMLElement>('button:enabled,input:enabled')].filter(node => !node.closest('[inert]'))
      const at = choices.indexOf(document.activeElement as HTMLElement)
      if (choices.length) choices[(at + (event.shiftKey ? -1 : 1) + choices.length) % choices.length]?.focus()
      event.preventDefault()
    }
  }, { signal, capture: true })

  function drawGrid() {
    if (signal.aborted) return
    const previous = content.scrollTop
    cancelAnimationFrame(frame)
    observer?.disconnect()
    chips.replaceChildren()
    results.replaceChildren()
    if (!model.catalog) return
    const installed = current === 'installed'
    const all = visiblePlugins(model.catalog, current)
    const choices: [string, string][] = [['', '全部']]
    if (installed) choices.push(['user', '用户插件'], ['official', '官方插件'])
    else for (const group of new Set(all.map(category))) choices.push([group, group])
    if (!choices.some(([value]) => value === filter)) filter = ''
    for (const [value, label] of choices) {
      const chip = pluginButton(label, () => {
        filter = value
        restart()
      }, '')
      chip.setAttribute('role', 'radio')
      chip.setAttribute('aria-checked', String(filter === value))
      chip.append(el('small', '', String(filtered(all, '', value).length)))
      chips.append(chip)
    }
    const rows = filtered(all, input.value, filter)
    if (!installed && order.value === 'name') rows.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
    const firstBatch = rows.slice(0, limit)
    const cards = new Map<Element, () => HTMLElement>()
    function grid(items: PluginRecord[]) {
      const root = el('div', 'oa-market-grid')
      for (const item of items) {
        function open() {
          if (reading) return
          origin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
          expanded = false
          opened = item.manifest.id
          drawDetail()
        }
        const placeholder = el('div', 'oa-gallery-tile')
        placeholder.dataset.market = String(!installed)
        const make = () => pluginCard(item, current, open, controls)
        if (items.length <= 12) placeholder.append(make())
        else cards.set(placeholder, make)
        root.append(placeholder)
      }
      results.append(root)
    }
    const empty = !input.value.trim() && !all.some(entry => entry.kind === 'user') && filter !== 'official'
    if (installed && empty && !model.readOnly) {
      const market = pluginButton('去插件市场', () => switchTab('market'))
      market.dataset.primary = ''
      const none = el('div', 'oa-gallery-nothing', icon('lucide/puzzle', 28), el('b', '', '还没装用户插件'), market)
      none.dataset.small = ''
      results.append(heading('用户插件', 0), none)
    }
    if (installed) {
      for (const kind of ['user', 'official']) {
        const items = firstBatch.filter(record => record.kind === kind)
        if (!items.length) continue
        results.append(heading(kind === 'user' ? '用户插件' : '官方插件', rows.filter(row => row.kind === kind).length))
        grid(items)
      }
    } else if (firstBatch.length) {
      results.append(heading(input.value.trim() ? '找到了' : filter || '全部', rows.length))
      grid(firstBatch)
    }
    if (!rows.length && !(installed && empty)) {
      const text = input.value.trim() ? '没有叫“' + input.value.trim() + '”的插件' : '这里还没有插件'
      results.append(el('div', 'oa-gallery-nothing', icon('general/search', 28), el('b', '', text)))
    }
    if (cards.size) {
      observer = new IntersectionObserver((entries) => {
        if (signal.aborted) return
        for (const entry of entries) {
          const make = cards.get(entry.target)
          if (!make) continue
          if (!entry.isIntersecting) entry.target.replaceChildren()
          else if (!entry.target.childElementCount) entry.target.append(make())
        }
      }, { root: content, rootMargin: (2 * Math.max(content.clientHeight, 1)) + 'px' })
      for (const target of cards.keys()) observer.observe(target)
    }
    if (rows.length > limit) {
      const loading = el('div', 'oa-market-grid')
      for (let i = 0; i < 3; i++) loading.append(el('div', 'oa-market-placeholder', el('i'), el('i')))
      results.append(loading)
      const near = () => {
        if (signal.aborted || !loading.isConnected) return
        if (loading.getBoundingClientRect().top > content.getBoundingClientRect().bottom + 400) return
        content.onscroll = null
        frame = requestAnimationFrame(() => { limit += 12; drawGrid() })
      }
      content.onscroll = near
      frame = requestAnimationFrame(near)
    } else content.onscroll = null
    content.scrollTop = previous
  }

  function checkedWords() {
    const minutes = Math.floor((Date.now() - (model.checkedAt ?? Date.now())) / 60_000)
    if (reading) checked.textContent = '正在核对…'
    else if (model.checking) checked.textContent = '正在查…'
    else if (!model.checkedAt || !model.available || model.catalog?.settingsIssue) checked.textContent = ''
    else if (!minutes) checked.textContent = '刚刚查过'
    else checked.textContent = minutes < 60 ? minutes + ' 分钟前查过' : Math.floor(minutes / 60) + ' 小时前查过'
  }
  function render() {
    if (signal.aborted) return
    const total = model.catalog ? visiblePlugins(model.catalog, 'installed').length : 0
    const installed = pluginButton('已安装', () => switchTab('installed'), '')
    const market = pluginButton('插件市场', () => switchTab('market'), '')
    installed.append(el('small', '', String(total)))
    for (const node of [installed, market]) {
      node.setAttribute('role', 'tab')
      node.setAttribute('aria-selected', String((node === installed) === (current === 'installed')))
    }
    tabs.replaceChildren(installed, market)
    page.toggleAttribute('data-offline', !model.available)
    refresh.toggleAttribute('data-turning', model.checking)
    refresh.disabled = reading || model.checking || !!model.pending
    add.disabled = reading || blocked(controls)
    message.textContent = model.error || (!model.catalog ? '正在读取本机插件目录…' : '')
    message.dataset.tone = model.catalog?.settingsIssue === 'source' ? 'warn' : 'bad'
    message.hidden = !message.textContent
    checkedWords()
    drawGrid()
    drawDetail()
  }
  function restart() {
    limit = current === 'installed' ? 24 : 12
    content.scrollTop = 0
    drawGrid()
  }
  function switchTab(tab: PluginTab) {
    close()
    current = tab
    input.value = filter = ''
    input.placeholder = tab === 'installed' ? '在已安装里找' : '在插件市场里找'
    input.setAttribute('aria-label', input.placeholder)
    order.hidden = tab === 'installed'
    foot.hidden = tab === 'installed'
    host.select(tab)
    limit = tab === 'installed' ? 24 : 12
    content.scrollTop = 0
    render()
  }
  input.oninput = restart
  order.onchange = restart
  const timer = setInterval(checkedWords, 60_000)
  const unsubscribe = model.subscribe(render)
  switchTab(first)
  return {
    switchTab, render,
    dispose() {
      life.abort()
      unsubscribe()
      clearInterval(timer)
      observer?.disconnect()
      cancelAnimationFrame(frame)
      content.onscroll = null
      close()
      foot.remove()
      page.remove()
    },
  }
}
