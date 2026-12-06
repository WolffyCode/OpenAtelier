import type { PermissionRequest } from '@openatelier/sdk';
import type { PendingRequestViewProps, RequestKey } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { RequestButton, type RequestButtonLook } from './request-card.tsx';

type RequestAction = NonNullable<PermissionRequest['actions']>[number];

const PRIMARY: RequestButtonLook = 'primary';
const NORMAL: RequestButtonLook = 'normal';
const QUIET: RequestButtonLook = 'quiet';
const DANGER: RequestButtonLook = 'danger';
const OTHER_KEYS: readonly RequestKey[] = ['2', '3', '4', '5'];

/** 按钮上的字。 */
export interface RequestLabels {
  /** 请求没带按钮时的两个。 */
  readonly deny: string;
  readonly allow: string;
  /** 引擎给的字是英文的；按意图认得出来的换成这里的。 */
  readonly byIntent?: Readonly<Partial<Record<NonNullable<RequestAction['intent']>, string>>>;
}

/** 一个按钮：按下去做什么、什么样子、接哪个键。 */
interface ButtonPlan {
  readonly action: RequestAction | null;
  readonly label: string;
  readonly look: RequestButtonLook;
  readonly requestKey: RequestKey | undefined;
  readonly isAllowing: boolean;
}

function planOf(
  action: RequestAction,
  look: RequestButtonLook,
  requestKey: RequestKey | undefined,
): ButtonPlan {
  return {
    action,
    label: action.label,
    look: action.variant === 'danger' ? DANGER : look,
    requestKey,
    isAllowing: action.behavior === 'allow',
  };
}

/**
 * 按钮从左到右：拒绝在最左、接 Esc；主要的那个同意在最右、接 ↩；别的同意在中间，接数字（从 2 起，1 留给主要的）。
 * 请求自带按钮就照它的，没带就给默认的两个。
 */
function buttonPlansOf(request: PermissionRequest, labels: RequestLabels): readonly ButtonPlan[] {
  const actions = request.actions ?? [];
  const denials = actions.filter((action) => action.behavior === 'deny');
  const approvals = actions.filter((action) => action.behavior === 'allow');
  const main = approvals.find((action) => action.variant === 'primary') ?? approvals[0];
  const others = approvals.filter((action) => action !== main);
  if (actions.length === 0) {
    const none = { action: null };
    return [
      { ...none, label: labels.deny, look: QUIET, requestKey: 'Escape', isAllowing: false },
      { ...none, label: labels.allow, look: PRIMARY, requestKey: 'Enter', isAllowing: true },
    ];
  }
  return [
    ...denials.map((action, index) => planOf(action, QUIET, index === 0 ? 'Escape' : undefined)),
    ...others.map((action, index) => planOf(action, NORMAL, OTHER_KEYS[index])),
    ...(main === undefined ? [] : [planOf(main, PRIMARY, 'Enter')]),
  ];
}

function answerWith(plan: ButtonPlan, actions: PendingRequestViewProps['actions']): void {
  if (!plan.isAllowing) {
    actions.deny();
  } else if (plan.action === null) {
    actions.approve();
  } else {
    actions.approve(plan.action.id);
  }
}

function labelOf(plan: ButtonPlan, labels: RequestLabels): string {
  const intent = plan.action?.intent;
  return (intent === undefined ? undefined : labels.byIntent?.[intent]) ?? plan.label;
}

/** 一个请求的全部按钮：请求自带的照它的，没带的用 `labels` 给拒绝、允许两个。 */
export function RequestButtons(props: {
  readonly request: PermissionRequest;
  readonly actions: PendingRequestViewProps['actions'];
  readonly labels: RequestLabels;
}): ReactNode {
  const { actions } = props;
  return buttonPlansOf(props.request, props.labels).map((plan) => (
    <RequestButton
      key={plan.action?.id ?? plan.label}
      label={labelOf(plan, props.labels)}
      look={plan.look}
      requestKey={plan.requestKey}
      onClick={() => answerWith(plan, actions)}
    />
  ));
}
