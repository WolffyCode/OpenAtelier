/** The arrow at the end of a field for a model, and the models to pick from. @module */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

/** So many are looked over at a glance; more can be searched. */
const GLANCE = 8

/** The models of a menu. */
export interface ModelMenuProps {
  readonly label: string
  readonly ids: readonly string[]
  readonly picked: string
  /** Ones that are in the table already. */
  readonly taken: ReadonlySet<string>
  readonly onPick: (id: string) => void
  readonly t: Words
}

function Choices({ label, ids, picked, taken, onPick, onClose, t }: ModelMenuProps & { readonly onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' })
    box.current?.querySelector<HTMLElement>('input, button:not(:disabled)')?.focus({ preventScroll: true })
    const closeOutside = (event: globalThis.PointerEvent): void => {
      if (!(event.target instanceof Node) || box.current?.parentElement?.contains(event.target) !== true) onClose()
    }
    window.addEventListener('pointerdown', closeOutside, true)
    return () => { window.removeEventListener('pointerdown', closeOutside, true) }
  }, [onClose])
  const closeOnEscape = useCallback((event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }, [onClose])
  const shown = ids.filter(id => id.toLowerCase().includes(query.trim().toLowerCase()))
  return <MenuSurface ref={box} className={css.modelMenu} role="menu" aria-label={label} onKeyDown={closeOnEscape}>
    {ids.length > GLANCE && <label className={css.menuSearch}><Icon name="lucide/search" size={13} />
      <input type="text" aria-label={t('listing.find')} placeholder={t('listing.find')} value={query} spellCheck={false} autoComplete="off"
        onChange={(event) => { setQuery(event.target.value) }} /></label>}
    <div data-choices="">{shown.map(id => <button key={id} type="button" className={css.choice} role="menuitemradio" aria-checked={id === picked} disabled={taken.has(id)} onClick={() => {
      onPick(id)
      onClose()
    }}>
      <code title={id}>{id}</code>
      {taken.has(id) && <small>{t('listing.taken')}</small>}
      {id === picked && <Icon name="lucide/check" size={13} />}
    </button>)}</div>
    {shown.length === 0 && <p>{t('listing.nothing')}</p>}
  </MenuSurface>
}

/**
 * Draw the arrow, with the models under it once it is pressed.
 * @param props - the models and what picking one does.
 * @returns the arrow; nothing without a model.
 */
export function ModelMenu(props: ModelMenuProps) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  if (props.ids.length === 0) return null
  return <span className={css.pick}>
    <button type="button" aria-haspopup="menu" aria-expanded={isOpen} aria-label={props.label} onClick={() => { setOpen(!isOpen) }}>
      <Icon name="lucide/chevron-down" size={14} />
    </button>
    {isOpen && <Choices {...props} onClose={close} />}
  </span>
}
