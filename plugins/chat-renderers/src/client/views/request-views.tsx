import {
  formatMessage,
  shortPathOf,
  type PathBases,
  type PermissionRequest,
  type ToolDetail,
} from '@openatelier/sdk';
import { diffOfEdit, UnifiedDiff, useText, type PendingRequestViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { commandPartsOf, folderNameOf } from '../models/command-paths.ts';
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

// 命令原文：缩短了的路径虚线下划，停上去看完整路径
function CommandText(props: { readonly command: string; readonly bases: PathBases }): ReactNode {
  const parts = commandPartsOf(props.command, props.bases);
  return (
    <pre className={styles.command}>
      {parts.map((part, index) =>
        part.fullPath === null ? (
          part.text
        ) : (
          <span key={index} className={styles.shortPath} title={part.fullPath}>
            {part.text}
          </span>
        ),
      )}
    </pre>
  );
}

// 要改、要写的文件：对话目录里写相对路径，停上去看完整路径
function FilePath(props: { readonly path: string; readonly bases: PathBases }): ReactNode {
  return (
    <div className={styles.path} title={props.path}>
      {shortPathOf(props.path, props.bases)}
    </div>
  );
}

// 请求要执行的那次调用能直接看懂的几种：命令原文、改动的 diff、要写的文件；别的返回 null
function previewOf(detail: ToolDetail | undefined, bases: PathBases): ReactNode {
  if (detail?.type === 'shell') {
    return <CommandText command={detail.command} bases={bases} />;
  }
  if (detail?.type === 'edit') {
    return (
      <>
        <FilePath path={detail.filePath} bases={bases} />
        <UnifiedDiff diff={diffOfEdit(detail)} filePath={detail.filePath} />
      </>
    );
  }
  if (detail?.type === 'write') {
    return (
      <>
        <FilePath path={detail.filePath} bases={bases} />
        <FilePeek path={detail.filePath} content={detail.content ?? ''} firstLine={1} />
      </>
    );
  }
  return null;
}

// 能直接看懂的先放原文，再写它为什么要做
function RequestBody(props: {
  readonly request: PermissionRequest;
  readonly bases: PathBases;
}): ReactNode {
  const { detail, input, description } = props.request;
  const preview = previewOf(detail, props.bases);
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

/**
 * 权限（也用在切模式和别的请求上）：要做什么、在哪个目录、原文；拒绝、允许。目录只写名字，下面的路径都相对它写，
 * 同一个目录不写两遍；完整路径停上去看。
 */
export function PermissionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, session, actions } = props;
  const { cwd } = session;
  return (
    <RequestCard
      icon={request.detail?.type === 'shell' ? COMMAND_ICON : SHIELD_ICON}
      title={titleOf(request, text)}
      note={cwd === null ? undefined : formatMessage(text.permissionIn, { cwd: folderNameOf(cwd) })}
      noteTitle={cwd ?? undefined}
      buttons={
        <RequestButtons
          request={request}
          actions={actions}
          labels={{ deny: text.deny, allow: text.allowOnce }}
        />
      }
    >
      <RequestBody request={request} bases={session} />
    </RequestCard>
  );
}
