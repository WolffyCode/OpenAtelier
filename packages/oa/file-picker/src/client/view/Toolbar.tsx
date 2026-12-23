/** The row above the listing: where to go, how the folder is shown, and the search field. */
import { useCallback, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Menu, Tooltip, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { PickerKeyName } from '../keys.ts'
import type { OrderKey } from '../model/entries.ts'
import type { PickerViewName } from '../model/memory.ts'
import { stepsTo, type PathStep } from '../model/paths.ts'
import type { PickerState } from '../model/picker.ts'
import type { PartProps } from './parts.tsx'
import css from './picker.module.css'

const VIEWS: readonly { readonly view: PickerViewName; readonly icon: IconName }[] = [
  { view: 'icons', icon: 'lucide/layout-grid' }, { view: 'list', icon: 'lucide/list' }, { view: 'columns', icon: 'lucide/columns-3' },
]
const ORDER_KEYS: readonly OrderKey[] = ['name', 'modified', 'size', 'kind']
const DIRECTIONS = { up: false, down: true } as const
const ICON_PX = 15
const SMALL_ICON_PX = 12

/** What the toolbar is given besides. */
export interface ToolbarProps extends PartProps {
  readonly capsOf: (key: PickerKeyName) => readonly string[]
  readonly searchField: RefObject<HTMLInputElement | null>
  readonly onSearchKey: (event: KeyboardEvent<HTMLInputElement>) => void
}

/**
 * The way to the folder shown.
 * @param state - what is shown.
 * @returns every folder on it, the disk first and by its name.
 */
export function wayOf({ folder, places }: PickerState): readonly PathStep[] {
  if (folder === undefined) return []
  return stepsTo(folder, disk => places?.locations.find(({ path }) => path === disk)?.label ?? disk)
}

function Tool({ icon, label, keys, isPressed, isDisabled = false, onPress }: {
  readonly icon: IconName
  readonly label: string
  readonly keys?: readonly string[]
  readonly isPressed?: boolean
  readonly isDisabled?: boolean
  readonly onPress: () => void
}): ReactNode {
  return (
    <Tooltip label={label} shortcutKeys={keys} portal>
      <button type="button" className={css.tool} aria-label={label} aria-pressed={isPressed} disabled={isDisabled} onClick={onPress}>
        <Icon name={icon} size={ICON_PX} />
      </button>
    </Tooltip>
  )
}

function ViewTool({ view, picker, ...tool }: Omit<Parameters<typeof Tool>[0], 'onPress'> & Pick<PartProps, 'picker'> & {
  readonly view: PickerViewName
}): ReactNode {
  const show = useCallback((): void => { picker.setView(view) }, [picker, view])
  return <Tool {...tool} onPress={show} />
}

/** The name of the folder shown, which lists the folders it is in. */
function Ancestors({ picker, state, t }: PartProps): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const way = wayOf(state)
  const above = way.slice(0, -1).toReversed()
  const items = above.map(({ name, path }): MenuEntry => ({
    id: path, label: name, icon: <Icon name={path === above.at(-1)?.path ? 'lucide/hard-drive' : 'lucide/folder'} size={ICON_PX} />,
  }))
  const close = useCallback((): void => { setOpen(false) }, [])
  const choose = useCallback((path: string): void => {
    setOpen(false)
    picker.enter(path)
  }, [picker])
  return (
    <Menu open={isOpen} onClose={close} items={items} portal autoFocus onSelect={choose} anchor={(
      <button type="button" className={css.current} aria-label={t('ancestors')} aria-haspopup="menu" aria-expanded={isOpen} disabled={above.length === 0}
        onClick={() => { setOpen(!isOpen) }}>
        <span>{way.at(-1)?.name}</span><Icon name="lucide/chevron-down" size={SMALL_ICON_PX} />
      </button>
    )} />
  )
}

function OrderMenu({ picker, state, t }: PartProps): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const { order } = state.look
  const items = useMemo((): readonly MenuEntry[] => [
    ...ORDER_KEYS.map((by): MenuEntry => ({ id: by, label: t(`order.${by}`), checked: order.by === by })),
    { type: 'separator', id: 'directions' },
    { id: 'up', label: t('order.up'), checked: !order.isReversed },
    { id: 'down', label: t('order.down'), checked: order.isReversed },
  ], [order, t])
  const close = useCallback((): void => { setOpen(false) }, [])
  const choose = useCallback((id: string): void => {
    setOpen(false)
    if (id === 'up' || id === 'down') picker.setOrder({ ...order, isReversed: DIRECTIONS[id] })
    else picker.setOrder({ ...order, by: id as OrderKey })
  }, [picker, order])
  return (
    <Menu open={isOpen} onClose={close} items={items} portal autoFocus align="end" onSelect={choose} anchor={(
      <button type="button" className={css.tool} aria-label={t('sort')} title={t('sort')} aria-haspopup="menu" aria-expanded={isOpen}
        onClick={() => { setOpen(!isOpen) }}><Icon name="lucide/arrow-up-down" size={ICON_PX} /></button>
    )} />
  )
}

/**
 * Draw the toolbar.
 * @param props - the picker, how keys are written, and the search field's ref and keys.
 * @returns the toolbar.
 */
export function Toolbar({ picker, state, t, capsOf, searchField, onSearchKey }: ToolbarProps): ReactNode {
  const { look, back, forward, query } = state
  return (
    <div className={css.toolbar} role="toolbar">
      <Tool icon="lucide/chevron-left" label={t('back')} keys={capsOf('goBack')} isDisabled={back.length === 0} onPress={picker.goBack} />
      <Tool icon="lucide/chevron-right" label={t('forward')} keys={capsOf('goForward')} isDisabled={forward.length === 0} onPress={picker.goForward} />
      <Tool icon="lucide/arrow-up" label={t('up')} keys={capsOf('goUp')} isDisabled={wayOf(state).length < 2} onPress={picker.goUp} />
      <Ancestors picker={picker} state={state} t={t} />
      <span className={css.space} />
      <div className={css.views} role="group" aria-label={t('view')}>
        {VIEWS.map(({ view, icon }) => (
          <ViewTool key={view} view={view} icon={icon} label={t(`view.${view}`)} keys={capsOf(view)} picker={picker} isPressed={look.view === view} />
        ))}
      </div>
      <OrderMenu picker={picker} state={state} t={t} />
      <Tool icon={look.isShowingHidden ? 'lucide/eye' : 'lucide/eye-off'} label={t(look.isShowingHidden ? 'hidden.hide' : 'hidden.show')}
        keys={capsOf('toggleHidden')} isPressed={look.isShowingHidden} onPress={picker.toggleHidden} />
      <label className={css.search}>
        <Icon name="lucide/search" size={SMALL_ICON_PX} />
        <input ref={searchField} value={query} aria-label={t('search')} placeholder={t('search.hint')} spellCheck={false} autoComplete="off"
          onKeyDown={onSearchKey} onChange={(event) => { picker.setQuery(event.currentTarget.value) }} />
        {query !== '' && (
          <button type="button" tabIndex={-1} aria-label={t('search.clear')} onClick={() => { picker.setQuery('') }}><Icon name="lucide/x" size={SMALL_ICON_PX} /></button>
        )}
      </label>
    </div>
  )
}
