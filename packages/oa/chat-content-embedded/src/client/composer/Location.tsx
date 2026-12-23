/** Card workspace selection. The workspace service owns the move, including the draft. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerModel, Location, Snapshot } from '@openatelier/chat-composer-model'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ComposerHost } from './host.ts'
import { usePopup, useRoomInCard } from './popup.ts'
import { useWords } from './locales.ts'
import css from './Location.module.css'
import shared from './Composer.module.css'

type PlaceProps = { location: Location; model: ComposerModel }

function greeting(hour: number) {
  if (hour < 5 || hour >= 23) return 'night'
  if (hour < 11) return 'morning'
  if (hour < 14) return 'noon'
  if (hour < 18) return 'afternoon'
  return 'evening'
}

/**
 * Greet the user in local time.
 * @returns the empty conversation heading.
 */
export function Greeting() {
  const t = useWords()
  return <h1 className={css.hello}>
    <svg aria-hidden="true" viewBox="0 0 290 210" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="38" y="22" width="128" height="92" rx="22" />
      <rect x="124" y="84" width="128" height="92" rx="22" />
    </svg>
    <span>{t(greeting(new Date().getHours()))}</span>
  </h1>
}

/**
 * Show the immutable destination after the first message.
 * @param props - the current host and project.
 * @returns the place beside the key hints.
 */
export function FixedPlace({ location }: { location: Location }) {
  const t = useWords()
  const { directories = [] } = location
  return <span className={css.fixed} title={[t('fixed'), ...directories].join('\n')}>
    <Icon name="lucide/folder" size={13} />
    <span className={css.name}>{location.project?.name ?? t('none')}</span>
    {directories.length > 0 && <span data-further-directories="" title={directories.join('\n')}>+{directories.length}</span>}
  </span>
}

function StarterIcon({ id }: { id: string }) {
  if (id === 'structure' || id === 'tests') return <Icon name={id === 'structure' ? 'lucide/search' : 'lucide/square-check'} size={15} />
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    {id === 'fix' ? <path d="M8 2l2 2m6-2-2 2M9 7V6a3 3 0 0 1 6 0v1M6 13H2m16 0h4M12 20a6 6 0 0 1-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3a6 6 0 0 1-6 6v-9M3 21q0-4 4-4m10 0q4 0 4 4" />
      : <path d="M12 3v14M5 10h14M5 21h14" />}
  </svg>
}

/**
 * Insert an editable prompt in the current language.
 * @param props - the suggestions and their owner.
 * @returns the starters while the draft is empty.
 */
export function QuickStarts({ snapshot, model }: { snapshot: Snapshot; model: ComposerModel }) {
  const t = useWords()
  if (!snapshot.quickStarts.length) return null
  return <div className={css.starters}>
    {snapshot.quickStarts.map(({ id }) => <button key={id} type="button" disabled={!snapshot.canEdit}
      onClick={() => { model.applyQuickStart(id, t('starter', { name: t(id) })) }}>
      <StarterIcon id={id} />{t(id)}
    </button>)}
  </div>
}

function Places({ location, model }: PlaceProps) {
  const t = useWords()
  const panel = useRef<HTMLDivElement>(null)
  useRoomInCard(panel)
  function project(id: string | null, label: string) {
    return <button type="button" role="menuitem" className={css.row} aria-current={(location.project?.id ?? null) === id}
      onClick={() => { model.selectProject(id) }}>
      <Icon name={id === null ? 'lucide/messages-square' : 'lucide/folder'} size={15} />
      <span className={css.name}>{label}</span>
    </button>
  }
  return <MenuSurface ref={panel} className={[shared.popover, css.picker].join(' ')} role="menu">
    {location.groups.flatMap(group => group.projects.map(item => <Fragment key={item.id}>{project(item.id, item.name)}</Fragment>))}
    {project(null, t('none'))}
    <button type="button" role="menuitem" className={css.row} onClick={() => { model.chooseOtherDirectory() }}>
      <Icon name="lucide/plus" size={15} />{t('other')}
    </button>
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
  const [open, setOpen] = useState(false)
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
  usePopup(root, open, () => { setOpen(false) })
  useEffect(() => model.onLocationRequest((request) => {
    setOpen(false)
    if (request.kind === 'project') workspace?.pick(request.id)
    if (request.kind === 'other') setAdding(true)
  }), [model, workspace])
  return <div className={css.strip}>
    <div className={css.buttons} ref={root}>
      <button type="button" className={css.project} aria-label={t('chooseProject')} title={project?.path ?? t('chooseProject')} aria-expanded={open}
        disabled={!workspace || !location.canChange} onClick={() => { setOpen(!open) }}>
        <Icon name="lucide/folder" size={16} /><span className={css.name}>{project?.name ?? t('chooseProject')}</span>
        <Icon name="lucide/chevron-down" size={12} />
      </button>
      {open && location.canChange && <Places location={location} model={model} />}
    </div>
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
