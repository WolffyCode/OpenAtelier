// 目录树卡：没打开文件夹时只有一句说明和「打开文件夹…」；打开了是文件夹名那一行加上树。空文件夹、读不了各有一块提示
import { Button, Icon, IconButton, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { FileTreeState } from '../models/tree-state.ts';
import { failureText } from './failure-text.ts';
import styles from './files.module.css';
import { TreeList, type FileTreeHandle } from './tree-list.tsx';

const PRIMARY = 'primary';
const BUTTON_TYPE = 'button';
const REFRESH_ICON = 'rotate-ccw';
const FOLDER_ICON = 'folder-open';
const PLACEHOLDER_ICON_SIZE = 28;

interface TreeViewProps {
  readonly model: FileTreeHandle;
  readonly state: FileTreeState;
}

function NoFolder(props: { readonly model: FileTreeHandle }): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.placeholder}>
      <div className={styles.placeholderTitle}>{text.noFolderTitle}</div>
      <div className={styles.placeholderHint}>{text.noFolderHint}</div>
      <Button variant={PRIMARY} onClick={() => void props.model.dispatch('openFolder', {})}>
        {text.openFolder}
      </Button>
    </div>
  );
}

function FolderBar(props: TreeViewProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  return (
    <div className={styles.folderBar}>
      <button
        type={BUTTON_TYPE}
        className={styles.folderName}
        title={text.changeFolder}
        onClick={() => void model.dispatch('openFolder', {})}
      >
        {state.folder?.name ?? text.cardType}
      </button>
      <span className={styles.folderBarSpacer} />
      <IconButton
        className={styles.folderBarButton}
        icon={REFRESH_ICON}
        label={text.refresh}
        onClick={() => void model.dispatch('refresh', {})}
      />
    </div>
  );
}

function EmptyFolder(): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.placeholder}>
      <span className={styles.placeholderIcon}>
        <Icon name={FOLDER_ICON} size={PLACEHOLDER_ICON_SIZE} />
      </span>
      <div className={styles.placeholderHint}>{text.emptyFolder}</div>
    </div>
  );
}

function FolderFailure(props: TreeViewProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const failure = state.folder === null ? null : state.listings.get(state.folder.path)?.failure;
  return (
    <div className={styles.placeholder}>
      <div className={styles.placeholderHint}>{failureText(failure ?? 'other', text)}</div>
      <div className={styles.placeholderActions}>
        <Button onClick={() => void model.dispatch('refresh', {})}>{text.retry}</Button>
        <Button onClick={() => void model.dispatch('openFolder', {})}>{text.reopen}</Button>
      </div>
    </div>
  );
}

function TreeBody(props: TreeViewProps): ReactNode {
  const { state } = props;
  const root = state.folder === null ? undefined : state.listings.get(state.folder.path);
  if (root === undefined || root.phase === 'loading') {
    return (
      <div className={styles.loadingRoot}>
        <span className={styles.spinner} />
      </div>
    );
  }
  if (root.phase === 'failed') {
    return <FolderFailure {...props} />;
  }
  if (state.rows.length === 0) {
    return <EmptyFolder />;
  }
  return <TreeList {...props} />;
}

/** 目录树卡的视图。 */
export function FileTreeView(props: ViewProps<FileTreeHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  if (state.folder === null) {
    return (
      <div className={styles.tree}>
        <NoFolder model={model} />
      </div>
    );
  }
  return (
    <div className={styles.tree}>
      <FolderBar model={model} state={state} />
      <TreeBody model={model} state={state} />
    </div>
  );
}
