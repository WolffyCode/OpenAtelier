// 名字框（照效果稿，新建和重命名共用，需求 0047）：新建是列表、图标的最前面多一项，重命名是那一项的名字原地变成输入框；
// 扩展名以前的部分选着可以直接改；↩、点别处定下名字，Esc 不要了
import { formatMessage, type FsEntry } from '@openatelier/sdk';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PickerText } from '../../../i18n/messages.ts';
import { spareName, stemLength } from '../models/entry-name.ts';
import type { NameOutcome } from '../models/file-operations.ts';
import { renameKeyCommand } from '../models/key-table.ts';
import { isListed } from '../models/picker-loader.ts';
import { NEW_ITEM_KINDS, type NewItemKind } from '../models/picker-menu.ts';
import { isFolder } from '../models/picker-rows.ts';
import { failureText } from './operation-text.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import styles from './picker.module.css';

/** 名字框怎么结束的：定不定、打的名字、是不是按键结束的（按键结束的把焦点还给目录内容，点别处结束的不抢焦点）。 */
interface NameFinish {
  readonly isSaved: boolean;
  readonly name: string;
  readonly isByKeyboard: boolean;
}

/** 正在起名字的那一项：新建的（还没建出来，种类和默认名字），或者要改名的（路径和现在的名字）。 */
type Naming =
  | { readonly kind: 'new'; readonly item: NewItemKind; readonly name: string }
  | {
      readonly kind: 'rename';
      readonly path: string;
      readonly name: string;
      readonly isFolder: boolean;
    };

/**
 * 名字框画在哪：`draft` 是目录内容最前面多出来的一项（`entry` 只用来画图标，还没有路径），`rename` 是 `path` 这一项的名字
 * 换成输入框。
 */
export type NameSlot =
  | { readonly kind: 'draft'; readonly entry: FsEntry; readonly input: ReactNode }
  | { readonly kind: 'rename'; readonly path: string; readonly input: ReactNode };

function isNewFolder(naming: Naming): boolean {
  return naming.kind === 'new' ? naming.item === 'folder' : naming.isFolder;
}

/** 名字框：挂上时选中扩展名以前的部分；键都留在框里（不让目录内容拿去按字母跳），↩ 定下、Esc 不要了，点别处也是定下。 */
function NameInput(props: {
  readonly initialName: string;
  readonly selectLength: number;
  readonly onFinish: (finish: NameFinish) => void;
}): ReactNode {
  const { text } = useTextContext();
  const { selectLength } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(0, selectLength);
  }, [selectLength]);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation();
    const command = renameKeyCommand(event);
    if (command === undefined) {
      return;
    }
    event.preventDefault();
    props.onFinish({
      isSaved: command.kind === 'commitName',
      name: event.currentTarget.value,
      isByKeyboard: true,
    });
  };
  return (
    <input
      ref={inputRef}
      className={styles.renameInput}
      aria-label={text.nameBox}
      defaultValue={props.initialName}
      spellCheck={false}
      onKeyDown={handleKeyDown}
      onBlur={(event) =>
        props.onFinish({ isSaved: true, name: event.currentTarget.value, isByKeyboard: false })
      }
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    />
  );
}

/** 新建的那一项还没建出来时拿什么画图标：照默认名字的扩展名画成那种文件，文件夹画成文件夹。 */
function draftEntry(naming: Naming): FsEntry {
  return {
    name: naming.name,
    path: naming.name,
    kind: isNewFolder(naming) ? 'dir' : 'file',
    hidden: false,
    readable: true,
  };
}

/** 新建的东西默认叫什么：「未命名文件夹」「未命名.md」，当前目录里有了就往后加数字。 */
function defaultNameOf(item: NewItemKind, context: PickerViewProps & { text: PickerText }): string {
  const { text } = context;
  const kind = NEW_ITEM_KINDS.find((each) => each.id === item);
  const extension = kind !== undefined && 'extension' in kind ? kind.extension : undefined;
  const baseName =
    extension === undefined ? text.untitledFolder : `${text.untitledFile}.${extension}`;
  const existingNames = context.state.listing.entries.map((entry) => entry.name);
  return spareName(baseName, { isFolder: extension === undefined, existingNames });
}

/** 新建、改名的结果用一句提示告诉用户；名字没变、现在不接的不提示。 */
function nameOutcomeText(
  outcome: NameOutcome,
  context: { readonly name: string; readonly doneMessage: string; readonly text: PickerText },
): string | undefined {
  const { name, text } = context;
  if (outcome.status === 'done') {
    return formatMessage(context.doneMessage, { name });
  }
  if (outcome.status === 'rejected') {
    return outcome.reason === 'taken' ? text.nameTaken : text.nameInvalid;
  }
  return outcome.status === 'failed'
    ? failureText({ reason: outcome.reason, name }, text)
    : undefined;
}

/** 名字定下来了：新建或者改名，结果提示一句。 */
function saveName(
  current: Naming,
  typed: string,
  deps: PickerViewProps & {
    readonly text: PickerText;
    readonly showToast: (message: string) => void;
  },
): void {
  const { model, text } = deps;
  const isNew = current.kind === 'new';
  const request = isNew
    ? model.dispatch('createItem', {
        kind: current.item === 'folder' ? 'folder' : 'file',
        name: typed,
      })
    : model.dispatch('rename', { path: current.path, name: typed });
  const doneMessage = isNew ? text.created : text.renamed;
  void request.then((outcome) => {
    const message = nameOutcomeText(outcome, { name: typed.trim(), doneMessage, text });
    if (message !== undefined) {
      deps.showToast(message);
    }
  });
}

/**
 * 起名字的过程：开始时定下默认名字（分栏里没地方改名，先换成列表），结束时新建或者改名，结果用一句提示告诉用户。
 * 同一次只结束一回：按 ↩ 以后名字框被拿掉时浏览器可能还会补一个失焦。
 */
export function useNaming(
  props: PickerViewProps & {
    readonly showToast: (message: string) => void;
    readonly focusContent: () => void;
  },
) {
  const { model, state, showToast } = props;
  const { text } = useTextContext();
  const [naming, setNaming] = useState<Naming | null>(null);
  const isOpenRef = useRef(false);
  const begin = (next: Naming): void => {
    if (state.view === 'columns') {
      void model.dispatch('setView', { view: 'list' });
      showToast(text.columnsNoRename);
    }
    isOpenRef.current = true;
    setNaming(next);
  };
  const startNew = (item: NewItemKind): void => {
    if (!isListed(state.listing) || state.busy !== null) {
      return;
    }
    void model.dispatch('setQuery', { query: '' });
    begin({ kind: 'new', item, name: defaultNameOf(item, { model, state, text }) });
  };
  const startRename = (path: string): void => {
    const row = state.rows.find((each) => each.entry.path === path);
    if (row === undefined || state.busy !== null) {
      return;
    }
    begin({ kind: 'rename', path, name: row.entry.name, isFolder: isFolder(row.entry) });
  };
  const finish = (finished: NameFinish): void => {
    if (!isOpenRef.current || naming === null) {
      return;
    }
    isOpenRef.current = false;
    setNaming(null);
    if (finished.isByKeyboard) {
      props.focusContent();
    }
    if (finished.isSaved) {
      saveName(naming, finished.name, { model, state, text, showToast });
    }
  };
  return { naming, startNew, startRename, finish };
}

/** 起名字的过程现在要画的名字框；没在起名字时是 `undefined`。 */
export function nameSlotOf(naming: ReturnType<typeof useNaming>): NameSlot | undefined {
  const current = naming.naming;
  if (current === null) {
    return undefined;
  }
  const input = (
    <NameInput
      initialName={current.name}
      selectLength={stemLength(current.name, isNewFolder(current))}
      onFinish={naming.finish}
    />
  );
  return current.kind === 'new'
    ? { kind: 'draft', entry: draftEntry(current), input }
    : { kind: 'rename', path: current.path, input };
}
