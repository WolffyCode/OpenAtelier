/** One open question and one reply for the whole form. */
import { useRef, useState } from 'react'
import type { ChatCard, ChatCardProps } from '../../../contract.ts'
import { CardFrame, CardHead, StateMark, Tile } from '../../view/parts/index.ts'
import { optionIcon } from '../choose/icons.tsx'
import { lineOf } from '../../model/fields.ts'
import { readAsk, answered, type Questionnaire } from './model.ts'
import css from './ask.module.css'

const zh = {
  pending: '还差 {n} 个要你定', defaults: '另 {n} 个先替你选好了，不对再改', readyTitle: '都选好了', edit: '改', ready: '选好了', missing: '还差 {n} 个', send: '发出去', sent: '已发送', own: '都不合适，自己写一句', recommend: '推荐', reply: '就按这 {n} 条做。' }
const en = {
  pending: '{n} questions left', defaults: '{n} preselected', readyTitle: 'Ready', edit: 'Edit', ready: 'Done', missing: '{n} remaining', send: 'Send', sent: 'Sent', own: 'Write an answer', recommend: 'Recommended', reply: 'Use these {n} answers.' }
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { oaQuestions: keyof typeof zh }
}

/** Form words. */
export const askWords = { zh, en, es: en, fr: en, de: en, pt: en, ru: en, ja: en }
const id = '@openatelier/chat-cards/ask'

function Ask({ data, actions, laterMessages, isWriting, t }: ChatCardProps<Questionnaire, 'oaQuestions'>) {
  const { questions } = data
  const [edits, setEdits] = useState<Record<number, string[]>>({})
  const [open, setOpen] = useState<number>()
  const [sent, setSent] = useState<string[]>()
  const submit = useRef<HTMLButtonElement>(null)
  const submitted = sent ?? answered(data, laterMessages)
  const values = questions.map((q, i) => edits[i] ?? q.initial)
  const missing = values.filter(v => !v.length).length
  const active = open ?? values.findIndex(v => !v.length)
  let title = t('readyTitle')
  if (missing) title = t('pending', { n: missing })
  if (submitted) title = t('sent')
  const defaults = questions.filter(q => q.initial.length).length
  const advance = (index: number) => {
    const next = values.findIndex((v, i) => i !== index && !v.length)
    setOpen(next)
    if (next < 0) requestAnimationFrame(() => submit.current?.focus())
  }
  const send = () => {
    const answers = values.map(entries => entries.join('、'))
    const text = [t('reply', { n: questions.length }), ...questions.map((q, i) => `${q.label}：${answers[i]}`)].join('\n')
    setSent(answers)
    void actions.send(text).then((ok) => { if (!ok) setSent(undefined) }, () => { setSent(undefined) })
  }
  return <CardFrame cardId={id}>
    {questions.length > 1 && <CardHead state={submitted ? 'passed' : 'running'} title={data.title ?? title}
      facts={missing && defaults && !submitted ? [{ text: t('defaults', { n: defaults }) }] : []}
      actions={<span className={css.lights}>{values.map((v, i) => <i key={i} data-done={!!submitted || !!v.length} />)}</span>} />}
    {questions.map((q, i) => {
      const hue = (['blue', 'violet', 'teal', 'green'] as const)[i % 4] ?? 'gray'
      const icon = <Tile hue={hue}>{optionIcon(q.icon, q.label)}</Tile>
      const selection = values[i] ?? []
      const result = submitted?.[i] ?? selection.join('、')
      if (submitted || (active !== i && questions.length > 1)) return <button type="button" key={i} disabled={!!submitted}
        className={css.row} onClick={() => { setOpen(i) }}>
        {submitted ? <StateMark state="passed" size={20} /> : icon}
        <span><small>{q.label}</small><b>{result || q.question}</b></span>{!submitted && <em>{t('edit')}</em>}
      </button>
      const choose = (name: string) => {
        let next = [name]
        if (q.multiple) next = selection.includes(name) ? selection.filter(s => s !== name) : [...selection, name]
        setEdits({ ...edits, [i]: next })
        if (!q.multiple) advance(i)
      }
      return <div className={css.panel} key={i} onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(-1)
        if (event.target instanceof HTMLInputElement) return
        const option = q.options[Number(event.key) - 1]
        if (option) choose(option.name)
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
        if (!event.key.startsWith('Arrow') || !buttons.length) return
        event.preventDefault()
        const delta = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1
        buttons[(buttons.indexOf(event.target as HTMLButtonElement) + delta + buttons.length) % buttons.length]?.focus()
      }}>
        <h5>{icon}{q.question}</h5>
        <div className={css.options} data-multiple={q.multiple} data-count={q.options.length}>
          {q.options.map((option, j) => <button key={j} type="button" aria-pressed={selection.includes(option.name)} onClick={() => { choose(option.name) }}>
            <kbd>{j + 1}</kbd>{option.recommended && <em>{t('recommend')}</em>}<b>{option.name}</b><small>{option.summary}</small>
          </button>)}
        </div>
        {q.custom && <div className={css.custom}><input placeholder={t('own')} maxLength={300} onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          const line = lineOf(event.currentTarget.value)
          if (line) choose(line)
        }} /><kbd>↵</kbd></div>}
        {q.multiple && <button type="button" disabled={!selection.length} onClick={() => { advance(i) }}>{t('ready')}</button>}
      </div>
    })}
    {!isWriting && !submitted && <div className={css.footer}><button type="button" ref={submit} disabled={missing > 0} onClick={send}>
      {missing ? t('missing', { n: missing }) : t('send')}
    </button></div>}
  </CardFrame>
}

/** Inline questionnaire, distinct from a tool waiting for permission. */
export const askCard: ChatCard<Questionnaire, 'oaQuestions'> = { id, locale: 'oaQuestions', fromFence: { language: 'oa-ask', read: readAsk }, View: Ask }
