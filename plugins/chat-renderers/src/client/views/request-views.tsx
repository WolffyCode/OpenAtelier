import {
  formatMessage,
  type PathBases,
  type PermissionRequest,
  type ToolDetail,
} from '@openatelier/sdk';
import { diffOfEdit, UnifiedDiff, useText, type PendingRequestViewProps } from '@openatelier/ui';
import { useState, type ClipboardEvent, type ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { commandPartsOf, displayPathOf, folderNameOf } from '../models/command-paths.ts';
import { OutputBlock } from './output-block.tsx';
import { FilePeek } from './file-peek.tsx';
import { PanelButton } from './panel.tsx';
import { RequestButtons } from './request-buttons.tsx';
import { RequestCard } from './request-card.tsx';
import styles from './request.module.css';

const SHIELD_ICON = 'shield';
const COMMAND_ICON = 'square-terminal';
const JSON_INDENT = 2;
const PLAIN_TEXT = 'text/plain';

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

/** 权限卡上的路径怎么写：缩短（对照对话目录、主目录）还是完整的。 */
interface PathWriting {
  readonly bases: PathBases;
  readonly isFull: boolean;
}

// 整段选中拷贝时交出原命令：缩短的只是显示，拿去终端跑的得是原样的
function copyWholeCommand(event: ClipboardEvent<HTMLElement>, command: string): void {
  const selected = document.getSelection()?.toString() ?? '';
  const shown = event.currentTarget.textContent;
  if (selected.trim() === '' || selected.trim() !== shown.trim()) {
    return;
  }
  event.clipboardData.setData(PLAIN_TEXT, command);
  event.preventDefault();
}

// 命令原文：缩短了的路径虚线下划，停上去看完整路径；切到完整路径时整条原样
function CommandText(props: {
  readonly command: string;
  readonly writing: PathWriting;
}): ReactNode {
  const { command, writing } = props;
  const parts = writing.isFull
    ? [{ text: command, fullPath: null }]
    : commandPartsOf(command, writing.bases);
  return (
    <pre className={styles.command} onCopy={(event) => copyWholeCommand(event, command)}>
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

// 要改、要写的文件：对话目录里写相对路径，缩短了的虚线下划、停上去看完整路径
function FilePath(props: { readonly path: string; readonly writing: PathWriting }): ReactNode {
  const { path, writing } = props;
  const short = writing.isFull ? path : displayPathOf(path, writing.bases);
  return (
    <div className={styles.path}>
      <span className={short === path ? undefined : styles.shortPath} title={path}>
        {short}
      </span>
    </div>
  );
}

// 请求要执行的那次调用能直接看懂的几种：命令原文、改动的 diff、要写的文件；别的返回 null
function previewOf(detail: ToolDetail | undefined, writing: PathWriting): ReactNode {
  if (detail?.type === 'shell') {
    return <CommandText command={detail.command} writing={writing} />;
  }
  if (detail?.type === 'edit') {
    return (
      <>
        <FilePath path={detail.filePath} writing={writing} />
        <UnifiedDiff diff={diffOfEdit(detail)} filePath={detail.filePath} />
      </>
    );
  }
  if (detail?.type === 'write') {
    return (
      <>
        <FilePath path={detail.filePath} writing={writing} />
        <FilePeek path={detail.filePath} content={detail.content ?? ''} firstLine={1} />
      </>
    );
  }
  return null;
}

// 卡上有没有缩短了的：目录只写了名字、命令或文件的路径缩了；都没有就不给「完整路径」
function hasShortened(request: PermissionRequest, bases: PathBases): boolean {
  const { detail } = request;
  if (bases.cwd !== null && folderNameOf(bases.cwd) !== bases.cwd) {
    return true;
  }
  if (detail?.type === 'shell') {
    return commandPartsOf(detail.command, bases).some((part) => part.fullPath !== null);
  }
  const isFileDetail = detail?.type === 'edit' || detail?.type === 'write';
  return isFileDetail && displayPathOf(detail.filePath, bases) !== detail.filePath;
}

// 能直接看懂的先放原文，再写它为什么要做
function RequestBody(props: {
  readonly request: PermissionRequest;
  readonly writing: PathWriting;
}): ReactNode {
  const { detail, input, description } = props.request;
  const preview = previewOf(detail, props.writing);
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
 * 同一个目录不写两遍；完整路径停上去看，或者按标题行的「完整路径」整张卡切过去（键盘、读屏也拿得到）。
 */
export function PermissionRequestView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, session, actions } = props;
  const [isFull, setFull] = useState(false);
  const { cwd } = session;
  const folder = cwd === null || isFull ? cwd : folderNameOf(cwd);
  return (
    <RequestCard
      icon={request.detail?.type === 'shell' ? COMMAND_ICON : SHIELD_ICON}
      title={titleOf(request, text)}
      note={folder === null ? undefined : formatMessage(text.permissionIn, { cwd: folder })}
      noteTitle={cwd ?? undefined}
      aside={
        hasShortened(request, session) ? (
          <PanelButton label={text.fullPaths} isPressed={isFull} onClick={() => setFull(!isFull)} />
        ) : null
      }
      buttons={
        <RequestButtons
          request={request}
          actions={actions}
          labels={{ deny: text.deny, allow: text.allowOnce }}
        />
      }
    >
      <RequestBody request={request} writing={{ bases: session, isFull }} />
    </RequestCard>
  );
}
