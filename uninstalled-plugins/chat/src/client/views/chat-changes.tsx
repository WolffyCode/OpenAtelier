import { formatMessage, shortPathOf, type PathBases } from '@openatelier/sdk';
import {
  countDiffLines,
  diffOfEdit,
  diffOfWrite,
  FileBadge,
  Icon,
  joinClassNames,
  UnifiedDiff,
  useText,
} from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { FileChange } from '../models/turn-changes.ts';
import styles from './chat-changes.module.css';

const PLAIN_BUTTON = 'button';
const EDIT_ICON = 'pencil';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;

/** 一个文件这一轮的改动：每一次的 diff，和加起来加了几行、删了几行。 */
interface FileDiffs {
  readonly filePath: string;
  readonly directory: string;
  readonly name: string;
  readonly diffs: readonly string[];
  readonly added: number;
  readonly removed: number;
}

function fileDiffsOf(change: FileChange, bases: PathBases): FileDiffs {
  const { filePath, edits } = change;
  const diffs = edits.map((edit) => (edit.type === 'edit' ? diffOfEdit(edit) : diffOfWrite(edit)));
  const counts = diffs.map(countDiffLines);
  const shownPath = shortPathOf(filePath, bases);
  const nameStart = Math.max(shownPath.lastIndexOf('/'), shownPath.lastIndexOf('\\')) + 1;
  return {
    filePath,
    directory: shownPath.slice(0, nameStart),
    name: shownPath.slice(nameStart),
    diffs,
    added: counts.reduce((total, count) => total + count.added, 0),
    removed: counts.reduce((total, count) => total + count.removed, 0),
  };
}

// 加了几行、删了几行；没有的那一半不写
function LineCounts(props: { readonly added: number; readonly removed: number }): ReactNode {
  const text = useText(chatMessages);
  const { added, removed } = props;
  return (
    <span className={styles.counts}>
      {added === 0 ? null : (
        <span className={styles.added}>{formatMessage(text.linesAdded, { n: added })}</span>
      )}
      {removed === 0 ? null : (
        <span className={styles.removed}>{formatMessage(text.linesRemoved, { n: removed })}</span>
      )}
    </span>
  );
}

/** 说完的一轮改过哪些文件：一行一个，点开看这个文件这一轮的全部改动。放不下时先省略目录，文件名总看得见。 */
export function ChatChanges(props: {
  readonly changes: readonly FileChange[];
  /** 路径照对话里的写法缩短：对话目录里写相对路径，主目录下写 `~/…`。 */
  readonly bases: PathBases;
  /** agent对话框上展开了的键；一个文件的键是 `keyPrefix` 加它的路径。 */
  readonly openPaths: readonly string[];
  readonly keyPrefix: string;
  readonly onExpand: (key: string, isExpanded: boolean) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { changes } = props;
  const { cwd, homePath } = props.bases;
  const files = useMemo(
    () => changes.map((change) => fileDiffsOf(change, { cwd, homePath })),
    [changes, cwd, homePath],
  );
  return (
    <div className={styles.changes}>
      <div className={styles.head}>
        <Icon name={EDIT_ICON} size={ICON_SIZE} />
        {formatMessage(text.changedFiles, { n: files.length })}
        <LineCounts
          added={files.reduce((total, file) => total + file.added, 0)}
          removed={files.reduce((total, file) => total + file.removed, 0)}
        />
      </div>
      {files.map((file) => {
        const key = `${props.keyPrefix}:${file.filePath}`;
        const isOpen = props.openPaths.includes(key);
        return (
          <div key={file.filePath}>
            <button
              type={PLAIN_BUTTON}
              className={joinClassNames(styles.file, isOpen && styles.open)}
              title={file.filePath}
              aria-expanded={isOpen}
              onClick={() => props.onExpand(key, !isOpen)}
            >
              <FileBadge path={file.filePath} />
              <span className={styles.name}>{file.name}</span>
              <span className={styles.directory}>{file.directory}</span>
              <LineCounts added={file.added} removed={file.removed} />
              <span className={styles.chevron}>
                <Icon name={CHEVRON} size={ICON_SIZE} />
              </span>
            </button>
            {isOpen ? (
              <div className={styles.diffs}>
                {file.diffs.map((diff, index) => (
                  <UnifiedDiff key={index} diff={diff} filePath={file.filePath} />
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
