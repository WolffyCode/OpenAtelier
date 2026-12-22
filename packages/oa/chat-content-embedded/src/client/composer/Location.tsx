/** Card workspace selection. The workspace service owns the move, including the draft. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerModel, Location, Snapshot } from '@openatelier/chat-composer-model'
import { abbreviateHomePath } from '@deepseek-ai/dsh-util-workspace-path'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { ComposerHost } from './host.ts'
import { Links } from './Links.tsx'
import { usePopup } from './popup.ts'
import { useWords } from './locales.ts'
import css from './Location.module.css'
import shared from './Composer.module.css'

function computerName(computer: Location['host'], local: string) {
  return computer && !computer.isLocal ? computer.name : local
}

type PlaceProps = { location: Location; model: ComposerModel }
const starterIcons = new Map<string, IconName>([['folder', 'lucide/folder'], ['search', 'lucide/search'], ['zap', 'lucide/zap']])

/**
 * Show the immutable destination after the first message.
 * @param props - the current host and project.
 * @returns the place beside the key hints.
 */
export function FixedPlace({ location }: { location: Location }) {
  const t = useWords()
  const { directories = [] } = location
  return <span className={css.fixed} title={[t('fixed'), ...directories].join('\n')}>
    <Icon name="lucide/laptop" size={12} />{computerName(location.host, t('local'))}
    <span className={css.slash}>/</span><span className={css.name}>{location.project?.name ?? t('none')}</span>
    {directories.length > 0 && <span data-further-directories="">+{directories.length}</span>}
  </span>
}

/**
 * Fill the draft using an available starter.
 * @param props - the suggestions and their owner.
 * @returns project starters, when available.
 */
export function QuickStarts({ snapshot, model }: { snapshot: Snapshot; model: ComposerModel }) {
  const t = useWords()
  if (snapshot.phase !== 'draft') return null
  return <div className={css.starters} data-hidden={!snapshot.quickStarts.length}>
    {snapshot.quickStarts.map(item => <button key={item.id} type="button" disabled={!snapshot.canEdit} onClick={() => { model.applyQuickStart(item.id) }}>
      <Icon name={starterIcons.get(item.icon) ?? 'lucide/sparkles'} size={14} />{t(item.id)}
    </button>)}
  </div>
}

type Column = 'host' | 'project'

function Places({ location, model, active, home }: PlaceProps & { active: Column; home: string | undefined }) {
  const t = useWords()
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
    const gap = 8
    const listHeight = element.querySelector<HTMLElement>('[data-list]')?.offsetHeight
    if (!listHeight) return
    function position() {
      if (!element || !viewport || !anchor || !listHeight) return
      const rect = anchor.getBoundingClientRect()
      const bounds = viewport.getBoundingClientRect()
      const before = rect.top - bounds.top
      const after = bounds.bottom - rect.bottom
      const below = before < element.offsetHeight && after > before
      const scale = rect.height / anchor.offsetHeight
      element.toggleAttribute('data-below', below)
      element.style.setProperty('--place-width', String((bounds.right - rect.left) / scale - gap) + 'px')
      const available = (below ? after : before) / scale
      const chrome = element.offsetHeight - (element.querySelector<HTMLElement>('[data-list]')?.offsetHeight ?? 0)
      element.style.setProperty('--list-height', String(Math.min(listHeight, available - chrome - gap)) + 'px')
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
        <div className={css.title}>{t('host')}</div>
        <div className={css.list} data-list="">
          <div className={css.row} aria-current="true">
            <Icon name="lucide/laptop" size={15} /><span className={css.name}>{computerName(host, t('local'))}</span>
            <span className={css.dot} data-online={host?.online} />
          </div>
        </div>
      </div>
      <div data-active={active === 'project'}>
        <div className={css.title}>{t('project')}</div>
        <input className={css.search} placeholder={t('search')} value={query} onChange={(event) => { setQuery(event.target.value) }} />
        <div className={css.list} data-list="">
          {location.groups.map((group) => {
            const projects = group.projects.filter(item => item.name.toLocaleLowerCase().includes(needle))
            if (!projects.length) return null
            return <div key={group.parent}>
              <div className={css.heading} title={group.parent}>{abbreviateHomePath(group.parent, home)}</div>
              {projects.map(item => <div key={item.id}>{project(item.id, item.name)}</div>)}
            </div>
          })}
          {t('none').includes(needle) && <div className={css.heading}>{t('chat')}</div>}
          {t('none').includes(needle) && project(null, t('none'))}
        </div>
      </div>
      <Links selection={query} />
    </div>
    <div className={css.footer}>
      <button type="button" role="menuitem" onClick={() => { model.chooseOtherDirectory() }}>
        <Icon name="lucide/plus" size={15} />{t('other')}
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
  const t = useWords()
  const [active, setActive] = useState<Column>()
  const { project } = location
  useLayoutEffect(() => {
    model.setWorkspace(workspace?.selectedId)
  }, [model, workspace?.selectedId])
  const [adding, setAdding] = useState(false)
  // A directory given up on may still be made a project later. The picker that waits for it is replaced, so another
  // directory can be chosen, and what it picks then is not the user's wish any more.
  const [picker, setPicker] = useState(0)
  const currentPicker = useRef(picker)
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, active !== undefined, () => { setActive(undefined) })
  useEffect(() => model.onLocationRequest((request) => {
    setActive(undefined)
    if (request.kind === 'project') workspace?.pick(request.id)
    if (request.kind === 'other') setAdding(true)
  }), [model, workspace])
  function button(column: Column, icon: IconName, title: string) {
    return <button type="button" title={t(column)} aria-expanded={active === column}
      disabled={!workspace || !location.canChange} onClick={() => { setActive(active === column ? undefined : column) }}>
      <Icon name={icon} size={15} /><span className={css.name}>{title}</span><Icon name="lucide/chevron-down" size={11} />
    </button>
  }
  return <div className={css.strip}>
    <div className={css.buttons} ref={root}>
      {button('host', 'lucide/laptop', computerName(location.host, t('local')))}
      {button('project', project ? 'lucide/folder' : 'lucide/messages-square', project?.name ?? t('none'))}
      {active && location.canChange && <Places location={location} model={model} active={active} home={host.home} />}
    </div>
    <span className={css.path} title={project?.path}>{project && abbreviateHomePath(project.path, host.home)}</span>
    {workspace && <Fragment key={picker}>{host.renderFactorySlot('workspace.picker', {
      addOnly: true, open: adding, selectedId: workspace.selectedId,
      onClose: () => { setAdding(false) },
      onPick: (id) => {
        if (currentPicker.current === picker) host.directoryRegistered(() => { workspace.pick(id) })
      },
      onAdopting: (registered) => {
        void host.directoryGiven(registered).then((stillCounts) => {
          if (stillCounts || currentPicker.current !== picker) return
          currentPicker.current += 1
          setPicker(currentPicker.current)
        })
      },
    })}</Fragment>}
  </div>
}
