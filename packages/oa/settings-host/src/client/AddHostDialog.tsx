/** The box that asks how to reach another computer. What is typed lives in it alone and goes with it. */
import { useCallback, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { SegmentedControl, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SettingsButton, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import {
  EMPTY_FORM, findProblem, splitAddress, type FormProblem, type HostForm, type HostTextField, type RouteKind,
} from './add-host-form.ts'
import type { HostTranslate } from './host-words.ts'
import { hostColorStyle, HostTile } from './HostTile.tsx'
import css from './AddHostDialog.module.css'

/** What a new host is drawn in. */
const NEW_HOST = { icon: 'server', color: 'sky' } as const

interface FieldProps {
  readonly name: HostTextField
  readonly label: string
  readonly example?: string
  /** It hides what is typed and may stay empty. */
  readonly isPassword?: boolean
  readonly form: HostForm
  readonly problem: FormProblem | undefined
  readonly startsHere?: boolean
  readonly onType: (name: HostTextField, event: ChangeEvent<HTMLInputElement>) => void
  readonly t: HostTranslate
}

function Field({ name, label, example, isPassword = false, form, problem, startsHere = false, onType, t }: FieldProps) {
  const id = useId()
  const [isShown, setShown] = useState(false)
  const turn = useCallback((): void => { setShown(now => !now) }, [])
  const said = problem?.field === name ? t(problem.words) : undefined
  return <div className={css.field}>
    <label htmlFor={id}>{label}{isPassword && <small>{t('optional')}</small>}</label>
    <span data-bad={said === undefined ? undefined : ''}>
      <input id={id} name={name} type={isPassword && !isShown ? 'password' : 'text'} placeholder={example} value={form[name]}
        autoComplete="off" spellCheck={false} aria-invalid={said !== undefined} aria-describedby={said === undefined ? undefined : `${id}-problem`}
        data-modal-autofocus={startsHere ? '' : undefined} onChange={(event) => { onType(name, event) }} />
      {isPassword && <SettingsTextButton onClick={turn}>{t(isShown ? 'hide' : 'show')}</SettingsTextButton>}
    </span>
    {said !== undefined && <p id={`${id}-problem`} role="alert">{said}</p>}
  </div>
}

/** What the box needs. */
export interface AddHostDialogProps {
  /** The ways there are; a web page has no SSH. */
  readonly kinds: readonly RouteKind[]
  /** The ways this window can connect over. */
  readonly connectable: readonly RouteKind[]
  /** The names of the user's SSH configuration. */
  readonly sshNames: readonly string[]
  /** One function for as long as the box is open. */
  readonly onClose: () => void
  readonly t: HostTranslate
}

/**
 * Draw the box over the settings.
 * @param props - the ways to connect, closing it and the copy.
 * @returns the box and the shade behind it.
 */
export function AddHostDialog({ kinds, connectable, sshNames, onClose, t }: AddHostDialogProps) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const [kind, setKind] = useState<RouteKind>('direct')
  const [form, setForm] = useState(EMPTY_FORM)
  const [problem, setProblem] = useState<FormProblem>()
  const [isRefused, setRefused] = useState(false)
  useModalLayer(box, true, onClose)
  /** What was said about the fields holds no more once one changes. */
  const fill = useCallback((parts: Partial<HostForm>): void => {
    setProblem(undefined)
    setRefused(false)
    setForm(typed => ({ ...typed, ...parts }))
  }, [])
  const type = useCallback((name: HostTextField, { target, nativeEvent }: ChangeEvent<HTMLInputElement>): void => {
    const isPasted = nativeEvent instanceof InputEvent && nativeEvent.inputType === 'insertFromPaste'
    const parts = name === 'host' && isPasted ? splitAddress(target.value) : undefined
    fill({ [name]: target.value, ...parts })
  }, [fill])
  const turnTo = useCallback((next: RouteKind): void => {
    fill({})
    setKind(next)
  }, [fill])
  const submit = useCallback((): void => {
    const found = findProblem(kind, form)
    setProblem(found)
    setRefused(found === undefined && !connectable.includes(kind))
    if (found !== undefined) box.current?.querySelector<HTMLInputElement>(`input[name="${found.field}"]`)?.focus()
  }, [kind, form, connectable])
  const submitOnEnter = (event: KeyboardEvent): void => {
    const isField = event.target instanceof HTMLInputElement && event.target.type !== 'checkbox'
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !isField) return
    event.preventDefault()
    submit()
  }
  const field = { form, problem, onType: type, t }
  return <div className={css.layer}>
    <div className={css.shade} aria-hidden="true" onClick={onClose} />
    <div ref={box} className={css.box} role="dialog" aria-modal="true" aria-label={t('adding')} style={hostColorStyle(NEW_HOST.color)}
      data-oa-add-host={kind} onKeyDown={submitOnEnter}>
      <header>
        <button type="button" className={css.close} aria-label={t('close')} title={t('close')} onClick={onClose}><Icon name="lucide/x" size={16} /></button>
        <HostTile {...NEW_HOST} size="medium" />
        <h2>{t('adding')}</h2>
      </header>
      <div className={css.body}>
        <SegmentedControl id={id} label={t('kinds')} value={kind} onChange={turnTo} className={css.kinds}
          options={kinds.map(value => ({ value, label: t(`kind.${value}`) }))} />
        <div key={kind} id={`${id}-${kind}-panel`} role="tabpanel" aria-labelledby={`${id}-${kind}`}>
          <p className={css.about}>{t(`about.${kind}`)}</p>
          <div className={css.fields}>
            {kind === 'direct' && <>
              <div className={css.address}>
                <Field {...field} name="host" label={t('host')} example={t('host.example')} startsHere />
                <Field {...field} name="port" label={t('port')} />
              </div>
              <Field {...field} name="password" label={t('password')} isPassword />
              <label className={css.check}>
                <input type="checkbox" checked={form.isSecure} onChange={({ target }) => { fill({ isSecure: target.checked }) }} />{t('secure')}
              </label>
            </>}
            {kind === 'ssh' && <>
              <Field {...field} name="target" label={t('target')} example={t('target.example')} />
              {sshNames.length > 0 && <div className={css.names} role="group" aria-label={t('sshNames')}>
                <span>{t('sshNames')}</span>
                {sshNames.map(name => <button key={name} type="button" aria-pressed={name === form.target} onClick={() => { fill({ target: name }) }}>{name}</button>)}
              </div>}
              <Field {...field} name="hostPassword" label={t('hostPassword')} isPassword />
            </>}
            {kind === 'relay' && <Field {...field} name="link" label={t('link')} example="https://…/#offer=…" />}
          </div>
        </div>
        {isRefused && <div className={css.refused} role="status"><b>{t('unavailable')}</b><p>{t('unavailable.about')}</p></div>}
        <div className={css.answers}>
          <SettingsButton onClick={onClose}>{t('cancel')}</SettingsButton>
          <SettingsButton isPrimary onClick={submit}>{t(kind === 'relay' ? 'pair' : 'connect')}</SettingsButton>
        </div>
      </div>
    </div>
  </div>
}
