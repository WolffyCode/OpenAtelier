import {
  Icon,
  joinClassNames,
  requestKeyProps,
  TextInput,
  useText,
  type PendingRequestViewProps,
  type RequestKey,
} from '@openatelier/ui';
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import {
  buildAnswerInput,
  isAnswered,
  isQuestionAnswered,
  parseQuestions,
  recommendedAnswers,
  toggleOption,
  type FormQuestion,
  type QuestionAnswers,
} from '../models/question-form.ts';
import { RequestButton, RequestCard, type RequestButtonLook } from './request-card.tsx';
import styles from './request.module.css';

const QUESTION_ICON = 'circle-help';
const CHECK_ICON = 'check';
const CHECK_SIZE = 10;
const PLAIN_BUTTON = 'button';
const ENTER_KEY: RequestKey = 'Enter';
const ESCAPE_KEY: RequestKey = 'Escape';
const PRIMARY: RequestButtonLook = 'primary';
const NORMAL: RequestButtonLook = 'normal';
const QUIET: RequestButtonLook = 'quiet';
const OPTION_KEYS: readonly RequestKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function Options(props: {
  readonly question: FormQuestion;
  readonly selected: readonly number[];
  readonly onToggle: (option: number) => void;
}): ReactNode {
  const text = useText(messages);
  const { question, selected } = props;
  return question.options.map((option, index) => {
    const isChosen = selected.includes(index);
    const key = OPTION_KEYS[index];
    return (
      <button
        key={option.label}
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.option, isChosen && styles.chosen)}
        aria-pressed={isChosen}
        onClick={() => props.onToggle(index)}
        {...(key === undefined ? {} : requestKeyProps(key))}
      >
        <span className={joinClassNames(styles.mark, question.isMultiSelect && styles.manyMark)}>
          <Icon name={CHECK_ICON} size={CHECK_SIZE} />
        </span>
        <span className={styles.optionText}>
          <span>{option.name}</span>
          {option.isRecommended ? (
            <span className={styles.recommended}>{text.recommended}</span>
          ) : null}
          {option.description === null ? null : (
            <span className={styles.optionNote}>{option.description}</span>
          )}
        </span>
        <span className={styles.optionKey} aria-hidden>
          {key}
        </span>
      </button>
    );
  });
}

function Progress(props: { readonly at: number; readonly count: number }): ReactNode {
  if (props.count <= 1) {
    return null;
  }
  return (
    <span className={styles.progress} aria-hidden>
      {Array.from({ length: props.count }, (_, index) => (
        <i key={index} className={joinClassNames(index <= props.at && styles.passed)} />
      ))}
    </span>
  );
}

/** 一题一题答：现在第几题、答成什么样；往前、往后、交回去。推荐的先替用户选上。 */
function useQuestionSteps(props: PendingRequestViewProps, questions: readonly FormQuestion[]) {
  const [answers, setAnswers] = useState<QuestionAnswers>(() => recommendedAnswers(questions));
  const [at, setAt] = useState(0);
  const { request, actions } = props;
  const question = questions[at];
  const isLast = at === questions.length - 1;
  const canGoOn =
    question !== undefined &&
    (isLast ? isAnswered(questions, answers) : isQuestionAnswered(question, at, answers));
  const goOn = () => {
    if (canGoOn && isLast) {
      actions.answer(buildAnswerInput(request.input, questions, answers));
    } else if (canGoOn) {
      setAt(at + 1);
    }
  };
  return { answers, setAnswers, at, question, isLast, canGoOn, goOn, goBack: () => setAt(at - 1) };
}

function StepButtons(props: {
  readonly steps: ReturnType<typeof useQuestionSteps>;
  readonly onDismiss: () => void;
}): ReactNode {
  const text = useText(messages);
  const { steps } = props;
  return (
    <>
      <RequestButton
        label={text.dismissQuestion}
        look={QUIET}
        requestKey={ESCAPE_KEY}
        onClick={props.onDismiss}
      />
      {steps.at === 0 ? null : (
        <RequestButton label={text.previousQuestion} look={NORMAL} onClick={steps.goBack} />
      )}
      <RequestButton
        label={steps.isLast ? text.submitAnswer : text.nextQuestion}
        look={PRIMARY}
        requestKey={ENTER_KEY}
        isDisabled={!steps.canGoOn}
        onClick={steps.goOn}
      />
    </>
  );
}

function QuestionSteps(
  props: PendingRequestViewProps & { readonly questions: readonly FormQuestion[] },
): ReactNode {
  const text = useText(messages);
  const { questions, actions } = props;
  const steps = useQuestionSteps(props, questions);
  const { answers, setAnswers, at, question } = steps;
  if (question === undefined) {
    return null;
  }
  const submitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === ENTER_KEY && !event.nativeEvent.isComposing) {
      event.preventDefault();
      steps.goOn();
    }
  };
  return (
    <RequestCard
      icon={QUESTION_ICON}
      title={question.question}
      note={question.isMultiSelect ? text.canPickMany : undefined}
      aside={<Progress at={at} count={questions.length} />}
      buttons={<StepButtons steps={steps} onDismiss={() => actions.deny()} />}
    >
      <Options
        question={question}
        selected={answers.selected[at] ?? []}
        onToggle={(option) => setAnswers(toggleOption(answers, question, { question: at, option }))}
      />
      <TextInput
        key={at}
        className={styles.other}
        placeholder={text.otherAnswer}
        aria-label={text.otherAnswer}
        value={answers.others[at] ?? ''}
        onKeyDown={submitOnEnter}
        onChange={(event) =>
          setAnswers({ ...answers, others: { ...answers.others, [at]: event.target.value } })
        }
      />
    </RequestCard>
  );
}

/** 提问：一次一题，选项（单选或多选）、「其他，自己写」；不回答、上一题、下一题，最后一题提交。 */
export function QuestionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const questions = useMemo(() => parseQuestions(request.input), [request.input]);
  if (questions !== null) {
    return <QuestionSteps {...props} questions={questions} />;
  }
  return (
    <RequestCard
      icon={QUESTION_ICON}
      title={request.title ?? text.questionTitle}
      buttons={
        <RequestButton
          label={text.dismissQuestion}
          look={QUIET}
          requestKey={ESCAPE_KEY}
          onClick={() => actions.deny()}
        />
      }
    >
      <div className={styles.reason}>{text.questionUnreadable}</div>
    </RequestCard>
  );
}
