import {
  Button,
  Icon,
  joinClassNames,
  TextInput,
  useText,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import {
  buildAnswerInput,
  isAnswered,
  parseQuestions,
  toggleOption,
  type FormQuestion,
  type QuestionAnswers,
} from '../models/question-form.ts';
import styles from './views.module.css';

const QUESTION_ICON = 'circle-help';
const ICON_SIZE = 15;
const PRIMARY = 'primary';
const PLAIN_BUTTON = 'button';
const NO_ANSWERS: QuestionAnswers = { selected: {}, others: {} };

function QuestionBlock(props: {
  readonly question: FormQuestion;
  readonly index: number;
  readonly answers: QuestionAnswers;
  readonly onChange: (answers: QuestionAnswers) => void;
}): ReactNode {
  const text = useText(messages);
  const { question, index, answers, onChange } = props;
  const selected = answers.selected[index] ?? [];
  return (
    <div className={styles.question}>
      <div className={styles.questionText}>{question.question}</div>
      {question.options.map((option, optionIndex) => (
        <button
          key={option.label}
          type={PLAIN_BUTTON}
          className={joinClassNames(
            styles.option,
            selected.includes(optionIndex) && styles.optionOn,
          )}
          aria-pressed={selected.includes(optionIndex)}
          onClick={() =>
            onChange(toggleOption(answers, question, { question: index, option: optionIndex }))
          }
        >
          <i className={question.isMultiSelect ? styles.checkbox : styles.radio} />
          <span>{option.label}</span>
          {option.description === null ? null : (
            <span className={styles.muted}>{option.description}</span>
          )}
        </button>
      ))}
      <TextInput
        className={styles.other}
        placeholder={text.otherAnswer}
        aria-label={text.otherAnswer}
        value={answers.others[index] ?? ''}
        onChange={(event) =>
          onChange({ ...answers, others: { ...answers.others, [index]: event.target.value } })
        }
      />
    </div>
  );
}

/** 提问：问题、选项（单选或多选）、「其他，自己写」；不回答、提交。 */
export function QuestionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const questions = useMemo(() => parseQuestions(request.input), [request.input]);
  const [answers, setAnswers] = useState(NO_ANSWERS);
  const canSubmit = questions !== null && isAnswered(questions, answers);
  return (
    <div className={styles.request}>
      <div className={styles.cardTitle}>
        <Icon name={QUESTION_ICON} size={ICON_SIZE} />
        {request.title ?? text.questionTitle}
      </div>
      {questions === null ? (
        <div className={styles.requestNote}>{text.questionUnreadable}</div>
      ) : (
        questions.map((question, index) => (
          <QuestionBlock
            key={question.question}
            question={question}
            index={index}
            answers={answers}
            onChange={setAnswers}
          />
        ))
      )}
      <div className={styles.requestButtons}>
        <Button onClick={() => actions.deny()}>{text.dismissQuestion}</Button>
        <Button
          variant={PRIMARY}
          disabled={!canSubmit}
          onClick={() => {
            if (questions !== null) {
              actions.answer(buildAnswerInput(request.input, questions, answers));
            }
          }}
        >
          {text.submitAnswer}
        </Button>
      </div>
    </div>
  );
}
