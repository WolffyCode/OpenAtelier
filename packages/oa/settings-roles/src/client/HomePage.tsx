/** The page of all roles: a card for each. */
import { useState } from 'react'
import { MARKET_KINDS } from '@openatelier/agent-market/types'
import { SettingsButton, SettingsFinder, SettingsItemTextButton, SettingsNothing, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Framed, NotConnected } from './Framed.tsx'
import type { PageProps, PartProps, Words } from './part-props.ts'
import { BLANK } from './role-form.ts'
import { RoleTile } from './RoleTile.tsx'
import type { ShownRole } from './roles-model.ts'
import css from './Roles.module.css'

/** So many roles are found at a glance. */
const FOUND_AT_A_GLANCE = 6
/** The roles the user is offered to begin with, by their drawings. */
const TEMPLATES = ['review', 'writing', 'pages'] as const

/** Stands for the link while a sentence is taken apart around it. */
const PAGE_MARK = '\u0000'
const NOWHERE: readonly string[] = []

/** One line of a card. What it says in full shows as it is pointed at. */
function Line({ name, value, empty }: { readonly name: string; readonly value: string; readonly empty: string }) {
  const isEmpty = value === ''
  return <><dt>{name}</dt><dd data-empty={isEmpty ? '' : undefined} title={value}>{isEmpty ? empty : value}</dd></>
}

function RoleCard({ role, places, model, t }: Pick<PartProps, 'model' | 't'> & { readonly role: ShownRole; readonly places: readonly string[] }) {
  const { id, name, description, isDefault, carried, troubled } = role
  return <li className={css.card} data-default={isDefault ? '' : undefined} data-oa-role={id}>
    <header>
      <RoleTile role={role} />
      <div>
        <h4><button type="button" title={name} onClick={() => { model.edit(id) }}>{name}</button>{isDefault && <i>{t('default')}</i>}</h4>
        <p title={description}>{description === '' ? t('noDescription') : description}</p>
      </div>
    </header>
    <dl>
      {MARKET_KINDS.map(kind => <Line key={kind} name={t(`kind.${kind}`)} empty={t('carries.none')}
        value={carried.filter(thing => thing.kind === kind).map(({ title }) => title).join(t('separator'))} />)}
      <Line name={t('usedBy')} value={isDefault ? t('usedBy.default') : places.join(t('separator'))} empty={t('usedBy.none')} />
    </dl>
    <footer>
      {!isDefault && <SettingsItemTextButton id={id} run={model.setDefault} data-main="">{t('makeDefault')}</SettingsItemTextButton>}
      {troubled > 0 && <span>{t('troubled', { count: troubled })}</span>}
      <i />
      <SettingsItemTextButton id={id} run={model.edit}>{t('edit')}</SettingsItemTextButton>
      <SettingsItemTextButton id={id} run={model.copy}>{t('copy')}</SettingsItemTextButton>
      {!isDefault && <SettingsItemTextButton id={id} run={model.askRemove} data-remove="">{t('remove')}</SettingsItemTextButton>}
    </footer>
  </li>
}

/** Offer something to begin with while there is only one role. */
function Templates({ model, t }: Pick<PartProps, 'model' | 't'>) {
  const makeFrom = (template: typeof TEMPLATES[number]): void => {
    model.makeFrom({ ...BLANK, name: t(`template.${template}`), description: t(`template.${template}.about`), prompt: t(`template.${template}.prompt`) }, template)
  }
  return <li className={css.templates}>
    <span>{t('templates')}</span>
    <div>{TEMPLATES.map(template => <button key={template} type="button" onClick={() => { makeFrom(template) }}>{t(`template.${template}`)}</button>)}</div>
  </li>
}

/** Say what a role is, with the way to where it is given to a CLI in the middle of the sentence. */
function About({ model, t }: Pick<PartProps, 'model' | 't'>) {
  const [before = '', after = ''] = t('about', { page: PAGE_MARK }).split(PAGE_MARK)
  return <p className={css.about}>{before}<SettingsTextButton onClick={model.showPresets}>{t('about.page')}</SettingsTextButton>{after}</p>
}

function found(roles: readonly ShownRole[], query: string): readonly ShownRole[] {
  const typed = query.trim().toLowerCase()
  return roles.filter(({ name, description }) => name.toLowerCase().includes(typed) || description.toLowerCase().includes(typed))
}

function NotFound({ query, t }: { readonly query: string; readonly t: Words }) {
  return <SettingsNothing isSmall icon="lucide/search" title={t('none.found', { query: query.trim() })} />
}

/**
 * Draw the roles.
 * @param props - the view and the model.
 * @returns the page.
 */
export function HomePage({ useView, usePlaces, model, t }: PageProps) {
  const view = useView(state => state)
  const places = usePlaces(known => known)
  const [query, setQuery] = useState('')
  const roles = view.roles ?? []
  const hasFinder = roles.length > FOUND_AT_A_GLANCE
  const shown = hasFinder ? found(roles, query) : roles
  return <Framed view={view} places={places} model={model} t={t}>
    <NotConnected t={t} />
    <About model={model} t={t} />
    <div className={css.top}>
      {hasFinder && <SettingsFinder label={t('find')} query={query} onChange={setQuery} />}
      <i />
      <SettingsButton icon="lucide/plus" onClick={model.make}>{t('new')}</SettingsButton>
    </div>
    <ul className={css.cards}>
      {shown.map(role => <RoleCard key={role.id} role={role} places={places.get(role.id) ?? NOWHERE} model={model} t={t} />)}
      {roles.length === 1 && <Templates model={model} t={t} />}
    </ul>
    {shown.length === 0 && <NotFound query={query} t={t} />}
  </Framed>
}
