// 就地起名字的框（需求 0079）：新建时是上级下面多出来的一行，改名时是那一行的名字。↩、点别处定下，Esc 不要了；
// 名字不能用时下面一个小气泡说为什么。改名时先选中扩展名前面那一段
import { stemLength } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { NAME_BOX_KEYS } from '../models/tree-keys.ts';
import type { NameProblem, TreeEditing } from '../models/tree-edit.ts';
import { FileIcon } from './file-icon.tsx';
import styles from './files.module.css';
import type { FileTreeHandle } from './tree-list.tsx';

const TEXT_INPUT = 'text';
const ALERT_ROLE = 'alert';
const TREE_SELECTOR = '[role="tree"]';
const START = 0;

function problemText(editing: TreeEditing, text: ReturnType<typeof messages.pick>): string | null {
  const texts: Readonly<Record<NameProblem, string>> = {
    empty: text.nameEmpty,
    'invalid-character': editing.kind === 'create' ? text.nameInvalidCreate : text.nameInvalid,
    taken: text.nameTaken,
    failed: text.nameFailed,
  };
  return editing.problem === null ? null : texts[editing.problem];
}

const COMMANDS_BY_KEY: Readonly<Record<string, 'commitEditing' | 'cancelEditing'>> = {
  [NAME_BOX_KEYS.commit]: 'commitEditing',
  [NAME_BOX_KEYS.cancel]: 'cancelEditing',
};

function keyHandler(model: FileTreeHandle): (event: KeyboardEvent<HTMLElement>) => void {
  return (event) => {
    // 名字框里的键都归它：方向键是挪光标，不是在树的行之间走，打字也不是打字定位
    event.stopPropagation();
    const command = COMMANDS_BY_KEY[event.key];
    if (command === undefined) {
      return;
    }
    event.preventDefault();
    const tree = event.currentTarget.closest<HTMLElement>(TREE_SELECTOR);
    // 名字框收起了焦点回到树上，键盘接着能用；名字不能用、名字框还在时焦点留在框里
    void model.dispatch(command, {}).then(() => {
      if (model.getState().editing === null) {
        tree?.focus({ preventScroll: true });
      }
    });
  };
}

/** 名字框：图标跟着打的名字变，名字不能用时下面说为什么。 */
export function NameBox(props: {
  readonly model: FileTreeHandle;
  readonly editing: TreeEditing;
}): ReactNode {
  const { model, editing } = props;
  const text = useText(messages);
  const inputRef = useRef<HTMLInputElement>(null);
  // 框里的字先放在视图里：命令是排着队异步做的，字等模型改完再回来的话，光标会被挪到最后
  const [typed, setTyped] = useState(editing.name);
  const placeholder = editing.isFolder ? text.folderNamePlaceholder : text.fileNamePlaceholder;
  const problem = problemText(editing, text);
  // 改名时选中扩展名前面那一段，新建时光标在空框里；只在名字框出现时选一次，打字时不再动
  const renamedName = editing.kind === 'rename' ? editing.originalName : null;
  const { isFolder } = editing;
  useLayoutEffect(() => {
    const input = inputRef.current;
    input?.focus();
    if (renamedName !== null) {
      input?.setSelectionRange(START, stemLength(renamedName, isFolder));
    }
  }, [renamedName, isFolder]);
  return (
    <>
      <FileIcon name={typed} isFolder={editing.isFolder} isExpanded={false} />
      <span className={styles.nameSlot}>
        <input
          ref={inputRef}
          className={styles.nameBox}
          type={TEXT_INPUT}
          aria-label={placeholder}
          placeholder={placeholder}
          value={typed}
          aria-invalid={editing.problem !== null}
          onChange={(event) => {
            setTyped(event.target.value);
            void model.dispatch('setEditingName', { name: event.target.value });
          }}
          onKeyDown={keyHandler(model)}
          // 点别处：名字能用就定下来，不能用就不要了（照 VS Code）；能不能用由模型按最新的字判断
          onBlur={() => void model.dispatch('commitEditing', { isLeaving: true })}
          onClick={(event) => event.stopPropagation()}
        />
        {problem === null ? null : (
          <span role={ALERT_ROLE} className={styles.nameProblem}>
            {problem}
          </span>
        )}
      </span>
    </>
  );
}
