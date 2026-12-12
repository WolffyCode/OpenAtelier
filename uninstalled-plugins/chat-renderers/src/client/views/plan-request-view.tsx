import { formatMessage } from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  Markdown,
  TextInput,
  useText,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import {
  planBlocksOf,
  planFeedbackOf,
  planTextOf,
  type PlanBlock,
  type StepReview,
} from '../models/plan-steps.ts';
import { RequestButton, RequestCard } from './request-card.tsx';
import { RequestButtons, type RequestLabels } from './request-buttons.tsx';
import styles from './plan.module.css';

const PLAIN_BUTTON = 'button';
const PLAN_ICON = 'list-checks';
const CHECK_ICON = 'check';
const CHECK_SIZE = 11;
const CHECKBOX = 'checkbox';
const QUIET = 'quiet';
const PRIMARY = 'primary';
const DENY_KEY = 'Escape';
const MAIN_KEY = 'Enter';
const UNTOUCHED: StepReview = { isDropped: false, comment: '' };

/** 计划里的一步：前面能勾掉，后面能写意见。 */
function PlanStep(props: {
  readonly step: Extract<PlanBlock, { kind: 'step' }>;
  readonly review: StepReview;
  readonly onReview: (review: StepReview) => void;
}): ReactNode {
  const text = useText(messages);
  const { step, review, onReview } = props;
  const [isWriting, setWriting] = useState(false);
  const n = step.index + 1;
  const isCommentShown = !review.isDropped && (isWriting || review.comment !== '');
  return (
    <div className={joinClassNames(styles.step, review.isDropped && styles.dropped)}>
      <button
        type={PLAIN_BUTTON}
        role={CHECKBOX}
        aria-checked={!review.isDropped}
        aria-label={formatMessage(text.keepStep, { n })}
        className={styles.box}
        onClick={() => onReview({ ...review, isDropped: !review.isDropped })}
      >
        {review.isDropped ? null : <Icon name={CHECK_ICON} size={CHECK_SIZE} />}
      </button>
      <div className={styles.stepBody}>
        <Markdown text={step.markdown} />
        {isCommentShown ? (
          <TextInput
            autoFocus={isWriting}
            value={review.comment}
            placeholder={text.commentPlaceholder}
            aria-label={formatMessage(text.commentOnStep, { n })}
            onChange={(event) => onReview({ ...review, comment: event.currentTarget.value })}
            onBlur={() => setWriting(false)}
          />
        ) : null}
      </div>
      {isCommentShown || review.isDropped ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.comment}
          aria-label={formatMessage(text.commentOnStep, { n })}
          onClick={() => setWriting(true)}
        >
          {text.writeComment}
        </button>
      )}
    </div>
  );
}

function planLabelsOf(text: Text): RequestLabels {
  return {
    deny: text.rejectPlan,
    allow: text.approvePlan,
    byIntent: {
      dismiss: text.rejectPlan,
      implement: text.approvePlan,
      implement_resume: text.approvePlanResume,
    },
  };
}

/**
 * 计划：编号的步骤能勾掉、能写意见，别的照 Markdown。没动过时是先不做、开始实施；动过以后主按钮是「按意见改」，
 * 等于拒绝并把意见带回去，由它自己改计划。
 */
export function PlanRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const planText = planTextOf(request);
  const blocks = useMemo(() => planBlocksOf(planText), [planText]);
  const [reviews, setReviews] = useState<ReadonlyMap<number, StepReview>>(new Map());
  const feedback = planFeedbackOf(blocks, reviews, {
    intro: text.planFeedbackIntro,
    drop: (step) => formatMessage(text.planFeedbackDrop, { step }),
    change: (step, comment) => formatMessage(text.planFeedbackChange, { step, comment }),
  });
  const buttons =
    feedback === null ? (
      <RequestButtons request={request} actions={actions} labels={planLabelsOf(text)} />
    ) : (
      <>
        <RequestButton
          label={text.rejectPlan}
          look={QUIET}
          requestKey={DENY_KEY}
          onClick={() => actions.deny()}
        />
        <RequestButton
          label={text.revisePlan}
          look={PRIMARY}
          requestKey={MAIN_KEY}
          onClick={() => actions.deny(feedback)}
        />
      </>
    );
  return (
    <RequestCard
      icon={PLAN_ICON}
      title={request.title ?? text.planTitle}
      note={text.planWaiting}
      buttons={buttons}
    >
      {blocks.map((block, index) =>
        block.kind === 'text' ? (
          <Markdown key={index} text={block.markdown} />
        ) : (
          <PlanStep
            key={index}
            step={block}
            review={reviews.get(block.index) ?? UNTOUCHED}
            onReview={(review) => setReviews(new Map(reviews).set(block.index, review))}
          />
        ),
      )}
    </RequestCard>
  );
}
