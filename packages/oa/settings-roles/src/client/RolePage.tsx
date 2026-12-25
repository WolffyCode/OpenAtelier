/** The page a role is filled in on, and the line at its foot that saves it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import type { Thing } from '@openatelier/agent-market/client/contract'
import { matching, type PictureOf } from '@openatelier/agent-market/client/parts'
import { MARKET_KINDS, type MarketKind } from '@openatelier/agent-market/types'
import { SettingsButton, SettingsField, SettingsFields, SettingsFinder, SettingsFoot, SettingsNothing } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { Framed } from './Framed.tsx'
import type { PageInjected, PageProps, PartProps } from './part-props.ts'
import { idsOf, inOrder, type RoleForm } from './role-form.ts'
import { isTroubled } from './thing-state.ts'
import { ThingRow } from './ThingRow.tsx'
import css from './Roles.module.css'

const PROMPT = 'prompt'

type Tab = typeof PROMPT | MarketKind

const TABS: readonly Tab[] = [PROMPT, ...MARKET_KINDS]

interface FormProps extends PartProps {
  readonly form: RoleForm
  readonly pictureOf: PictureOf
}

function TabButton({ tab, isShown, form, view, onPick, t }: Omit<FormProps, 'model' | 'pictureOf'> & {
  readonly tab: Tab
  readonly isShown: boolean
  readonly onPick: (tab: Tab) => void
}) {
  const things = (view.things ?? []).filter(({ kind }) => kind === tab)
  const ids = idsOf(form.draft)
  const carried = things.filter(({ added }) => added !== undefined && ids.includes(added.id))
  const counts = { count: carried.length, all: things.length }
  return <button type="button" role="tab" aria-selected={isShown} title={things.length === 0 ? undefined : t('tab.count', counts)} onClick={() => { onPick(tab) }}>
    {t(tab === PROMPT ? PROMPT : `kind.${tab}`)}
    {things.length > 0 && <small>{counts.count}/{counts.all}</small>}
    {carried.some(isTroubled) && <i role="img" aria-label={t('tab.troubled')} title={t('tab.troubled')} />}
  </button>
}

function Prompt({ form, model, t }: Pick<FormProps, 'form' | 'model' | 't'>) {
  return <>
    <textarea aria-label={t('prompt')} placeholder={t('prompt.example')} value={form.draft.prompt} spellCheck={false}
      onChange={(event) => { model.fill({ prompt: event.target.value }) }} />
    <p className={css.under}>{t('prompt.about')}</p>
  </>
}

function MarketButton({ model, t, isSoft = false }: Pick<PartProps, 'model' | 't'> & { readonly isSoft?: boolean }) {
  return <SettingsButton isSoft={isSoft} onClick={model.goToMarket}>{t('goMarket')}<Icon name="lucide/chevron-right" size={14} /></SettingsButton>
}

function NoThings({ kind, model, t }: Pick<PartProps, 'model' | 't'> & { readonly kind: MarketKind }) {
  return <SettingsNothing icon="lucide/puzzle" title={t(`none.${kind}`)}>
    <p>{t(`none.${kind}.about`)}</p>
    <MarketButton model={model} t={t} isSoft />
  </SettingsNothing>
}

function Things({ things, query, form, view, model, pictureOf, t }: FormProps & {
  readonly things: readonly Thing[]
  readonly query: string
}) {
  const shown = matching(things, query)
  if (shown.length === 0) return <SettingsNothing isSmall icon="lucide/search" title={t('thing.notFound', { query: query.trim() })} />
  const ids = idsOf(form.draft)
  const begun = idsOf(form.begun)
  return <ul className={css.things}>
    {shown.map(thing => <ThingRow key={thing.key} thing={thing} isCarried={ids.includes(thing.key)} isNew={!begun.includes(thing.key)}
      agents={view.agents} model={model} pictureOf={pictureOf} t={t} />)}
  </ul>
}

/** The card under the names: its tabs are its head, and what is picked there fills it. */
function Contents(props: FormProps) {
  const { form, view, model, t } = props
  const [tab, setTab] = useState<Tab>(PROMPT)
  const [query, setQuery] = useState('')
  const pick = useCallback((next: Tab): void => {
    setTab(next)
    setQuery('')
  }, [])
  const things = tab === PROMPT ? [] : inOrder((view.things ?? []).filter(({ kind }) => kind === tab), form.begun)
  return <section className={css.contents} data-fills={tab === PROMPT ? '' : undefined}>
    <header>
      <div role="tablist">{TABS.map(entry => <TabButton key={entry} tab={entry} isShown={entry === tab} form={form} view={view} onPick={pick} t={t} />)}</div>
      {tab !== PROMPT && things.length > 0 && <>
        <SettingsFinder label={t(`find.${tab}`)} query={query} onChange={setQuery} />
        <MarketButton model={model} t={t} />
      </>}
    </header>
    {tab === PROMPT && <Prompt form={form} model={model} t={t} />}
    {tab !== PROMPT && things.length === 0 && view.things !== undefined && <NoThings kind={tab} model={model} t={t} />}
    {tab !== PROMPT && things.length > 0 && <Things {...props} things={things} query={query} />}
  </section>
}

function Names({ form: { roleId, draft: { name, description }, fault }, model, t }: Pick<FormProps, 'form' | 'model' | 't'>) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { if (roleId === undefined || fault !== undefined) field.current?.focus() }, [roleId, fault])
  const writeName = useCallback((text: string): void => { model.fill({ name: text }) }, [model])
  const writeDescription = useCallback((text: string): void => { model.fill({ description: text }) }, [model])
  return <SettingsFields>
    <SettingsField ref={field} label={t('name')} value={name} placeholder={t('name.example')} error={fault === undefined ? undefined : t(`name.${fault}`)}
      onWrite={writeName} />
    <SettingsField label={t('description')} note={t('optional')} value={description} placeholder={t('description.example')}
      onWrite={writeDescription} />
  </SettingsFields>
}

/**
 * Draw a role to be filled in.
 * @param props - the view, the model, and which role it is; none for a new one.
 * @returns the page.
 */
export function RolePage({ useView, usePlaces, model, pictureOf, t, roleId }: PageProps & { readonly roleId: RoleId | undefined }) {
  const view = useView(state => state)
  const places = usePlaces(known => known)
  const { form } = view
  const isKnown = view.roles !== undefined
  useEffect(() => { if (isKnown) model.begin(roleId) }, [model, roleId, isKnown])
  useEffect(() => model.end, [model])
  const isMine = form !== undefined && form.roleId === roleId
  return <Framed view={view} places={places} model={model} t={t}>
    {isMine && <div className={css.role}>
      <Names form={form} model={model} t={t} />
      <Contents form={form} view={view} model={model} pictureOf={pictureOf} t={t} />
    </div>}
  </Framed>
}

/**
 * Draw the foot of that page: removing the role, leaving it as it was, and saving it.
 * @param props - the view and the model.
 * @returns the line; nothing while no role is filled in.
 */
export function RoleFoot({ useView, model, t }: PropsRuntime<'oa.settings.foot'> & PropsLocale<'oaRoles'> & InjectFace<PageInjected>) {
  const { form, roles, isOffline } = useView(state => state)
  const roleId = form?.roleId
  const remove = useCallback((): void => { if (roleId !== undefined) model.askRemove(roleId) }, [model, roleId])
  if (form === undefined) return null
  const canRemove = roles?.some(role => role.id === roleId && !role.isDefault) === true
  return <SettingsFoot note={t('notConnected')} failure={form.failure === undefined ? undefined : t('failed', { reason: form.failure })}
    remove={canRemove ? { label: t('role.remove'), run: remove } : undefined}>
    <SettingsButton onClick={model.showAll}>{t('cancel')}</SettingsButton>
    <SettingsButton isPrimary disabled={form.isSaving || isOffline} onClick={model.save}>{t(roleId === undefined ? 'make' : 'save')}</SettingsButton>
  </SettingsFoot>
}
