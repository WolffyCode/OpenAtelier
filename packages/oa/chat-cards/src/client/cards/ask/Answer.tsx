/** A submitted questionnaire stays readable as plain text in other clients. */
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    oaAnswers: { summary: string; answers: string }
  }
}

/** Only an entire questionnaire reply may fold. */
export const answersRule: UserTextRule<'oaAnswers'> = {
  id: 'oaAnswers', order: -15,
  match(text, from) {
    if (from !== 0) return undefined
    const [summary = '', ...rows] = text.split('\n')
    const count = /^(?:就按这 (\d+) 条做。|Use these (\d+) answers\.)$/u.exec(summary)
    if (!count || Number(count[1] ?? count[2]) !== rows.length || !rows.every(row => /^.+：.+$/u.test(row))) return undefined
    return { id: 'oaAnswers', start: 0, end: text.length, data: { summary, answers: rows.join('\n') } }
  },
}

/** Expand all submitted answers. @param props - matched node. @returns a summary and optional detail. */
export function Answer({ node }: UserTextNodeProps<'oaAnswers'>) {
  return <details><summary>{node.data.summary}</summary>{node.data.answers}</details>
}
