import { formatMessage, type PermissionRequest, type ToolDetail } from '@openatelier/sdk';
import {
  Button,
  Icon,
  Markdown,
  UnifiedDiff,
  useText,
  type ButtonVariant,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { OutputBlock } from './output-block.tsx';
import styles from './views.module.css';

type RequestAction = NonNullable<PermissionRequest['actions']>[number];

const SHIELD_ICON = 'shield';
const PLAN_ICON = 'list-checks';
const ICON_SIZE = 15;
const JSON_INDENT = 2;
const PRIMARY: ButtonVariant = 'primary';
const DANGER: ButtonVariant = 'danger';
const VARIANTS: Readonly<Record<NonNullable<RequestAction['variant']>, ButtonVariant>> = {
  primary: PRIMARY,
  secondary: 'normal',
  danger: DANGER,
};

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
    return <OutputBlock>{detail.command}</OutputBlock>;
  }
  if (detail?.type === 'edit' && detail.unifiedDiff !== undefined) {
    return <UnifiedDiff diff={detail.unifiedDiff} />;
  }
  if (detail?.type === 'write') {
    return <OutputBlock>{[detail.filePath, detail.content ?? ''].join('\n\n')}</OutputBlock>;
  }
  return null;
}

function RequestBody(props: { readonly request: PermissionRequest }): ReactNode {
  const { detail, input, description } = props.request;
  const preview = previewOf(detail);
  if (preview !== null) {
    return preview;
  }
  if (description !== undefined) {
    return <div className={styles.requestNote}>{description}</div>;
  }
  if (input === undefined) {
    return null;
  }
  return <OutputBlock>{JSON.stringify(input, null, JSON_INDENT)}</OutputBlock>;
}

// 请求自带按钮就照它的；没带就给默认的拒绝、允许一次
function RequestButtons(props: {
  readonly request: PermissionRequest;
  readonly actions: PendingRequestViewProps['actions'];
  readonly labels: { readonly deny: string; readonly allow: string };
}): ReactNode {
  const { request, actions, labels } = props;
  if (request.actions === undefined || request.actions.length === 0) {
    return (
      <div className={styles.requestButtons}>
        <Button onClick={() => actions.deny()}>{labels.deny}</Button>
        <Button variant={PRIMARY} onClick={() => actions.approve()}>
          {labels.allow}
        </Button>
      </div>
    );
  }
  return (
    <div className={styles.requestButtons}>
      {request.actions.map((action) => (
        <Button
          key={action.id}
          variant={VARIANTS[action.variant ?? 'secondary']}
          onClick={() =>
            action.behavior === 'allow' ? actions.approve(action.id) : actions.deny()
          }
        >
          {action.label}
        </Button>
      ))}
    </div>
  );
}

/** 权限（也用在切模式和别的请求上）：要做什么、在哪个目录、原文；拒绝、允许。 */
export function PermissionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, session, actions } = props;
  return (
    <div className={styles.request}>
      <div className={styles.cardTitle}>
        <Icon name={SHIELD_ICON} size={ICON_SIZE} />
        {titleOf(request, text)}
      </div>
      {session.cwd === null ? null : (
        <div className={styles.requestNote}>
          {formatMessage(text.permissionIn, { cwd: session.cwd })}
        </div>
      )}
      <RequestBody request={request} />
      <RequestButtons
        request={request}
        actions={actions}
        labels={{ deny: text.deny, allow: text.allowOnce }}
      />
    </div>
  );
}

/** 计划：「提议的计划」，Markdown；先不做、开始实施。 */
export function PlanRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const planText =
    request.detail?.type === 'plan' ? request.detail.text : (request.description ?? '');
  return (
    <div className={styles.request}>
      <div className={styles.cardTitle}>
        <Icon name={PLAN_ICON} size={ICON_SIZE} />
        {request.title ?? text.planTitle}
      </div>
      <Markdown text={planText} />
      <RequestButtons
        request={request}
        actions={actions}
        labels={{ deny: text.rejectPlan, allow: text.approvePlan }}
      />
    </div>
  );
}
