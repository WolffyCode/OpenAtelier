/** Card workspace selection. The workspace service owns the move, including the draft. */
import { useEffect, useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerModel, Location, Snapshot } from '@openatelier/chat-composer-model'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { ComposerHost } from './host.ts'
import { Links } from './Links.tsx'
import { usePopup } from './popup.ts'
import css from './Location.module.css'
import shared from './Composer.module.css'

type PlaceProps = { location: Location; model: ComposerModel }
const text = { local: '本机', host: '电脑', project: '目录', none: '不放项目', chat: '只聊天', search: '搜目录', other: '从本机选别的目录…', fixed: '对话开始后不能换位置' }
const starterIcons = new Map<string, IconName>([['folder', 'lucide/folder'], ['search', 'lucide/search'], ['zap', 'lucide/zap']])

/**
 * Show the immutable destination after the first message.
 * @param props - the current host and project.
 * @returns the place beside the key hints.
 */
export function FixedPlace({ location }: { location: Location }) {
  return <span className={css.fixed} title={text.fixed}>
    <Icon name="lucide/laptop" size={12} />{location.host?.name ?? text.local}
    <span className={css.slash}>/</span><span className={css.name}>{location.project?.name ?? text.none}</span>
  </span>
}

/**
 * Fill the draft using an available starter.
 * @param props - the suggestions and their owner.
 * @returns project starters, when available.
 */
export function QuickStarts({ snapshot, model }: { snapshot: Snapshot; model: ComposerModel }) {
  if (snapshot.phase !== 'draft') return null
  return <div className={css.starters} data-hidden={!snapshot.quickStarts.length}>
    {snapshot.quickStarts.map(item => <button key={item.id} type="button" onClick={() => { model.applyQuickStart(item.id) }}>
      <Icon name={starterIcons.get(item.icon) ?? 'lucide/sparkles'} size={14} />{item.label}
    </button>)}
  </div>
}

type Column = 'host' | 'project'

function Places({ location, model, active }: PlaceProps & { active: Column }) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const host = location.host
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = panel.current
    if (!element) return
    const viewport = element.closest('[data-conversation-scroll]')
    const anchor = element.parentElement
    if (!viewport || !anchor) return
    function position() {
      if (!element || !viewport || !anchor) return
      const rect = anchor.getBoundingClientRect()
      const bounds = viewport.getBoundingClientRect()
      const before = rect.top - bounds.top
      const after = bounds.bottom - rect.bottom
      const below = before < element.offsetHeight && after > before
      const scale = rect.height / anchor.offsetHeight
      element.toggleAttribute('data-below', below)
      element.style.setProperty('--place-width', String((bounds.right - rect.left) / scale) + 'px')
      const available = (below ? after : before) / scale
      const chrome = element.offsetHeight - (element.querySelector<HTMLElement>('[data-list]')?.offsetHeight ?? 0)
      element.style.setProperty('--list-height', String(Math.min(196, available - chrome - 8)) + 'px')
    }
    const resize = new ResizeObserver(position)
    resize.observe(viewport)
    position()
    return () => { resize.disconnect() }
  }, [])
  function project(id: string | null, label: string) {
    return <button type="button" role="menuitem" className={css.row} aria-current={(location.project?.id ?? null) === id}
      onClick={() => { model.selectProject(id) }}>
      <Icon name={id === null ? 'lucide/messages-square' : 'lucide/folder'} size={15} />
      <span className={css.name}>{label}</span>
    </button>
  }
  return <MenuSurface ref={panel} className={[shared.popover, css.picker].join(' ')} role="menu">
    <div className={css.columns}>
      <div data-active={active === 'host'}>
        <div className={css.title}>{text.host}</div>
        <div className={css.list} data-list="">
          <div className={css.row} aria-current="true">
            <Icon name="lucide/laptop" size={15} />{host?.name ?? text.local}
            <span className={css.dot} data-online={host?.online} />
          </div>
        </div>
      </div>
      <div data-active={active === 'project'}>
        <div className={css.title}>{text.project}</div>
        <input className={css.search} placeholder={text.search} value={query} onChange={(event) => { setQuery(event.target.value) }} />
        <div className={css.list} data-list="">
          {location.groups.map((group) => {
            const projects = group.projects.filter(item => item.name.toLocaleLowerCase().includes(needle))
            if (!projects.length) return null
            return <div key={group.parent}>
              <div className={css.heading} title={group.parent}>{group.parent}</div>
              {projects.map(item => <div key={item.id}>{project(item.id, item.name)}</div>)}
            </div>
          })}
          {text.none.includes(needle) && <div className={css.heading}>{text.chat}</div>}
          {text.none.includes(needle) && project(null, text.none)}
        </div>
      </div>
      <Links selection={query} />
    </div>
    <div className={css.footer}>
      <button type="button" role="menuitem" onClick={() => { model.chooseOtherDirectory() }}>
        <Icon name="lucide/plus" size={15} />{text.other}
      </button>
    </div>
  </MenuSurface>
}

/**
 * Show the draft destination and the add-only directory picker.
 * @param props - the location, its commands and the card's workspace picker.
 * @returns the strip on the draft box.
 */
export function LocationStrip({ location, model, host, workspace }: PlaceProps & {
  host: ComposerHost
  workspace: ComposerBarViewProps['workspace']
}) {
  const [active, setActive] = useState<Column>()
  const selected = workspace?.selectedId
  const project = selected === undefined
    ? location.project
    : location.groups.flatMap(group => group.projects).find(item => item.id === selected) ?? null
  const [adding, setAdding] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, active !== undefined, () => { setActive(undefined) })
  useEffect(() => model.onLocationRequest((request) => {
    setActive(undefined)
    if (request.kind === 'project') workspace?.pick(request.id)
    if (request.kind === 'other') setAdding(true)
  }), [model, workspace])
  function button(column: Column, icon: IconName, title: string) {
    return <button type="button" title={text[column]} aria-expanded={active === column}
      disabled={!workspace || !location.canChange} onClick={() => { setActive(active === column ? undefined : column) }}>
      <Icon name={icon} size={15} /><span className={css.name}>{title}</span><Icon name="lucide/chevron-down" size={11} />
    </button>
  }
  return <div className={css.strip}>
    <div className={css.buttons} ref={root}>
      {button('host', 'lucide/laptop', location.host?.name ?? text.local)}
      {button('project', project ? 'lucide/folder' : 'lucide/messages-square', project?.name ?? text.none)}
      {active && <Places location={{ ...location, project }} model={model} active={active} />}
    </div>
    <span className={css.path} title={project?.path}>{project?.path}</span>
    {workspace && host.renderFactorySlot('workspace.picker', {
      addOnly: true, open: adding, selectedId: workspace.selectedId,
      onClose: () => { setAdding(false) }, onPick: workspace.pick,
    })}
  </div>
}
