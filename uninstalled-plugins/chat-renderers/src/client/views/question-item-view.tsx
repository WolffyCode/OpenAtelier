import { formatMessage, type ChatItem } from '@openatelier/sdk';
import { useText, type ChatItemViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { Disclosure } from './disclosure.tsx';
import styles from './views.module.css';

type QuestionItem = Extract<ChatItem, { kind: 'tool.question' }>;

const QUESTION_ICON = 'circle-help';
const SEPARATOR = ' · ';

function isQuestionItem(item: ChatItem): item is QuestionItem {
  return item.kind === 'tool.question';
}

/**
 * agent 用提问工具问过的问题：折成一行「问了 N 个问题 · 已回答」，点开看每个问题和回答。
 * 待回答时的表单是待处理请求（提问卡），这里只是时间线上留下的那次调用。
 */
export function QuestionItemView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, isExpanded, actions } = props;
  if (!isQuestionItem(item)) {
    return null;
  }
  const { questions, answers } = item.data.detail;
  const state = answers === null ? text.questionUnanswered : text.questionAnswered;
  const summary = (
    <span>
      {[formatMessage(text.questionAsked, { n: questions.length }), state].join(SEPARATOR)}
    </span>
  );
  return (
    <Disclosure
      icon={QUESTION_ICON}
      summary={summary}
      isExpanded={isExpanded}
      onToggle={(next) => actions.setExpanded(next)}
    >
      {questions.map((question, index) => (
        <div key={question.question} className={styles.question}>
          <div className={styles.questionText}>{question.question}</div>
          <div className={styles.muted}>{answers?.[index] ?? text.questionNoAnswer}</div>
        </div>
      ))}
    </Disclosure>
  );
}
