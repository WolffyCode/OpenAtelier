/** The configuration side of the model picker. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ProfileBook } from '@openatelier/agent-contracts/public'
import type { ProfilePanel, ProfileRow } from '@openatelier/chat-agent-sessions/client/service'
import type { ComposerModel, Picker, Snapshot } from '@openatelier/chat-composer-model'
import { Icon, iconNamed } from '@openatelier/ui-brand/client/icons'
import { ConfirmMode } from './ModePicker.tsx'
import { useWords } from './locales.ts'
import css from './Picker.module.css'

/** @param props The open picker and the Host profile library.
 * @returns A checked list for this conversation's directory.
 */
export function ProfileMenu({ model, snapshot, picker, panel }: {
  model: ComposerModel
  snapshot: Snapshot
  picker: Picker
  panel: ProfilePanel
}) {
  const t = useWords()
  const agents = useSyncExternalStore(listener => panel.agents.subscribe(listener), () => panel.agents.getSnapshot())
  const [book, setBook] = useState<ProfileBook>()
  const [pending, confirm] = useState<ProfileRow>()
  const [error, fail] = useState<string>()
  const [attempt, retry] = useState(0)
  const cwd = snapshot.location.project?.path
  useEffect(() => {
    let open = true
    setBook(undefined)
    void panel.access({ kind: 'list' }, cwd).then((result) => {
      if (open) { setBook(result); fail(undefined) }
    }, (reason: unknown) => { if (open) fail(reason instanceof Error ? reason.message : t('preset.invalid')) })
    return () => { open = false }
  }, [panel, cwd, attempt, t])
  const edit = (id: string) => { model.close(); panel.open({ kind: 'edit', id, ...(cwd && { cwd }) }) }
  const live = snapshot.phase !== 'draft'
  const selection = live ? snapshot.current : picker.path
  const supplier = agents.find(agent => agent.id === selection?.cliId)?.suppliers.find(entry => entry.id === selection?.supplierId)
  const selected = supplier?.models.find(entry => entry.id === selection?.modelId)
  const create = () => {
    if (!selection || !supplier?.providerId || !selected) return
    const { modeId, strengthId } = selection
    const featureValues = snapshot.switches.flatMap((item) => {
      if (item.kind !== 'own' || item.type === 'order' || item.category === 'planning') return []
      return [{ configId: item.id, value: item.currentValue }]
    })
    const fields = {
      provider: supplier.providerId, name: selected.label, model: selected.id,
      ...(live && modeId && { modeId }), ...(live && strengthId && { thinkingOptionId: strengthId }), ...(live && { featureValues }),
    }
    model.close()
    panel.open({ kind: 'create', fields, ...(cwd && { cwd }) })
  }
  const apply = useCallback(async (row: ProfileRow) => {
    try {
      const result = await panel.access({ kind: 'check', ref: row.profile }, cwd)
      const checked = panel.rows(result, panel.agents.getSnapshot()).find(entry => entry.profile.id === row.profile.id)
      if (!checked || !model.applyProfile?.(checked)) fail(t('preset.invalid'))
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : t('preset.invalid'))
    }
  }, [panel, cwd, model, t])
  const finish = useCallback((ok: boolean) => {
    confirm(undefined)
    if (ok && pending) void apply(pending)
  }, [pending, apply])
  const pick = (row: ProfileRow) => {
    if (!row.choice) edit(row.profile.id)
    else if (row.unattended) confirm(row)
    else void apply(row)
  }
  const rows = book ? panel.rows(book, agents) : []
  return <>
    <div className={css.profileTop}>
      <strong>{t('preset.profiles')}</strong>
      <button type="button" disabled={!supplier?.providerId || !selected} onClick={create}>
        {live ? t('preset.current') : t('preset.add')}
      </button>
      <button type="button" onClick={() => { model.close(); panel.open() }}>{t('preset.manage')}</button>
    </div>
    <div className={css.choices} data-choices=""><div className={css.list}>
      {error && <button type="button" className={css.more} onClick={() => { retry(attempt + 1) }}>{error} · {t('preset.retry')}</button>}
      {!error && !rows.length && <div className={css.title}>{book ? t('preset.empty') : t('loading')}</div>}
      {rows.map((row) => {
        const { profile, description, choice } = row
        const { issue } = row
        const loading = issue?.kind === 'loading'
        const why = issue?.kind === 'missing' ? t('preset.missing') : t('preset.invalid')
        const label = issue && 'reason' in issue ? issue.reason : why
        return <div key={profile.id} className={css.profileRow}>
          <button type="button" role="menuitem" disabled={loading} onClick={() => { pick(row) }} data-profile-pick={profile.id}>
            <span data-profile-color={profile.color}><Icon name={iconNamed(`lucide/${profile.icon ?? 'bot'}`)} size={18} /></span>
            <span className={css.name}>{profile.name}<small data-invalid={!choice}>{choice ? description : label}</small></span>
          </button>
          <button type="button" disabled={loading} onClick={() => { edit(profile.id) }}>{t('preset.modify')}</button>
        </div>
      })}
    </div></div>
    {pending && <ConfirmMode mode={{ label: pending.description }} finish={finish} />}
  </>
}
