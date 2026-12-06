import { formatMessage, type PermissionRequest, type ToolDetail } from '@openatelier/sdk';
import { diffOfEdit, UnifiedDiff, useText, type PendingRequestViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { OutputBlock } from './output-block.tsx';
import { FilePeek } from './file-peek.tsx';
import { RequestButtons } from './request-buttons.tsx';
import { RequestCard } from './request-card.tsx';
import styles from './request.module.css';

const SHIELD_ICON = 'shield';
const COMMAND_ICON = 'square-terminal';
const JSON_INDENT = 2;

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
  if (detail?.type === 'edit') {
    return (
      <>
        <div className={styles.path}>{detail.filePath}</div>
        <UnifiedDiff diff={diffOfEdit(detail)} filePath={detail.filePath} />
      </>
    );
  }
  if (detail?.type === 'write') {
    return (
      <>
        <div className={styles.path}>{detail.filePath}</div>
        <FilePeek path={detail.filePath} content={detail.content ?? ''} firstLine={1} />
      </>
    );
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
