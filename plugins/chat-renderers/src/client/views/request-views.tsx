import { formatMessage, type PermissionRequest, type ToolDetail } from '@openatelier/sdk';
import {
  Markdown,
  UnifiedDiff,
  useText,
  type PendingRequestViewProps,
  type RequestKey,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { OutputBlock } from './output-block.tsx';
import { RequestButton, RequestCard, type RequestButtonLook } from './request-card.tsx';
import styles from './request.module.css';

type RequestAction = NonNullable<PermissionRequest['actions']>[number];

const SHIELD_ICON = 'shield';
const PLAN_ICON = 'list-checks';
const COMMAND_ICON = 'square-terminal';
const JSON_INDENT = 2;
const PRIMARY: RequestButtonLook = 'primary';
const NORMAL: RequestButtonLook = 'normal';
const QUIET: RequestButtonLook = 'quiet';
const DANGER: RequestButtonLook = 'danger';
const OTHER_KEYS: readonly RequestKey[] = ['2', '3', '4', '5'];

function titleOf(request: PermissionRequest, text: Text): string {
  if (request.title !== undefined) {
    return request.title;
  }
  if (request.kind === 'mode') {
    return text.modePermissionTitle;
  }
  const byDetail: Partial<Record<ToolDetail['type'], string>> = {
    shell: text.shellPermissionTitle,
    edit: text.editPermissionTitle,
    write: text.writePermissionTitle,
  };
  const known = request.detail === undefined ? undefined : byDetail[request.detail.type];
  return known ?? formatMessage(text.permissionTitle, { tool: request.name });
}

// 请求要执行的那次调用能直接看懂的几种：命令原文、改动的 diff、要写的文件；别的返回 null
function previewOf(detail: ToolDetail | undefined): ReactNode {
  if (detail?.type === 'shell') {
    return <pre className={styles.command}>{detail.command}</pre>;
  }
  if (detail?.type === 'edit' && detail.unifiedDiff !== undefined) {
    return <UnifiedDiff diff={detail.unifiedDiff} />;
  }
  if (detail?.type === 'write') {
    return <OutputBlock>{[detail.filePath, detail.content ?? ''].join('\n\n')}</OutputBlock>;
  }
  return null;
}

// 能直接看懂的先放原文，再写它为什么要做
function RequestBody(props: { readonly request: PermissionRequest }): ReactNode {
  const { detail, input, description } = props.request;
  const preview = previewOf(detail);
  if (preview !== null || description !== undefined) {
    return (
      <>
        {preview}
        {description === undefined ? null : <div className={styles.reason}>{description}</div>}
      </>
    );
  }
  if (input === undefined) {
    return null;
  }
  return <OutputBlock>{JSON.stringify(input, null, JSON_INDENT)}</OutputBlock>;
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
function buttonPlansOf(
  request: PermissionRequest,
  labels: { readonly deny: string; readonly allow: string },
): readonly ButtonPlan[] {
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

function RequestButtons(props: {
  readonly request: PermissionRequest;
  readonly actions: PendingRequestViewProps['actions'];
  readonly labels: { readonly deny: string; readonly allow: string };
}): ReactNode {
  const { actions } = props;
  return buttonPlansOf(props.request, props.labels).map((plan) => (
    <RequestButton
      key={plan.action?.id ?? plan.label}
      label={plan.label}
      look={plan.look}
      requestKey={plan.requestKey}
      onClick={() => answerWith(plan, actions)}
    />
  ));
}

/** 权限（也用在切模式和别的请求上）：要做什么、在哪个目录、原文；拒绝、允许。 */
export function PermissionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, session, actions } = props;
  const { cwd } = session;
  return (
    <RequestCard
      icon={request.detail?.type === 'shell' ? COMMAND_ICON : SHIELD_ICON}
      title={titleOf(request, text)}
      note={cwd === null ? undefined : formatMessage(text.permissionIn, { cwd })}
      buttons={
        <RequestButtons
          request={request}
          actions={actions}
          labels={{ deny: text.deny, allow: text.allowOnce }}
        />
      }
    >
      <RequestBody request={request} />
    </RequestCard>
  );
}

/** 计划：「提议的计划」，Markdown；先不做、开始实施。 */
export function PlanRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const planText =
    request.detail?.type === 'plan' ? request.detail.text : (request.description ?? '');
  return (
    <RequestCard
      icon={PLAN_ICON}
      title={request.title ?? text.planTitle}
      note={text.planWaiting}
      buttons={
        <RequestButtons
          request={request}
          actions={actions}
          labels={{ deny: text.rejectPlan, allow: text.approvePlan }}
        />
      }
    >
      <Markdown text={planText} />
    </RequestCard>
  );
}
