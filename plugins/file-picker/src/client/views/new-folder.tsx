// 新建文件夹（照效果稿）：列表、图标的最前面多一项「未命名文件夹」，名字全选着可以直接改；↩、点别处建，Esc 不建
import { formatMessage } from '@openatelier/sdk';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { renameKeyCommand } from '../models/key-table.ts';
import { defaultFolderName } from '../models/new-folder-name.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import styles from './picker.module.css';

/** 名字框怎么结束的：建不建、打的名字、是不是按键结束的（按键结束的把焦点还给目录内容，点别处结束的不抢焦点）。 */
interface FolderOutcome {
  readonly isSaved: boolean;
  readonly name: string;
  readonly isByKeyboard: boolean;
}

/** 正在起名字的新文件夹，没在建时是 `null`。 */
export type NewFolderDraft = { readonly name: string } | null;

/** 名字框：挂上时全选；键都留在框里（不让目录内容拿去按字母跳），↩ 建、Esc 不建，点别处也是建。 */
export function NewFolderInput(props: {
  readonly initialName: string;
  readonly onFinish: (outcome: FolderOutcome) => void;
}): ReactNode {
  const { text } = useTextContext();
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation();
    const command = renameKeyCommand(event);
    if (command === undefined) {
      return;
    }
    event.preventDefault();
    props.onFinish({
      isSaved: command.kind === 'commitFolder',
      name: event.currentTarget.value,
      isByKeyboard: true,
    });
  };
  return (
    <input
      ref={inputRef}
      className={styles.renameInput}
      aria-label={text.newFolderName}
      defaultValue={props.initialName}
      spellCheck={false}
      onKeyDown={handleKeyDown}
      onBlur={(event) =>
        props.onFinish({ isSaved: true, name: event.currentTarget.value, isByKeyboard: false })
      }
      onClick={(event) => event.stopPropagation()}
    />
  );
}

/**
 * 新建文件夹的过程：开始时起一个不重名的默认名字（分栏里先换成列表），结束时建或者不建，结果用一句提示告诉用户。
 * 同一次只结束一回：按 ↩ 以后名字框被拿掉时浏览器可能还会补一个失焦。
 */
export function useNewFolder(
  props: PickerViewProps & {
    readonly showToast: (message: string) => void;
    readonly focusContent: () => void;
  },
) {
  const { model, state, showToast } = props;
  const { text } = useTextContext();
  const [draft, setDraft] = useState<NewFolderDraft>(null);
  const isOpenRef = useRef(false);
  const start = (): void => {
    const canCreate = state.options.allowCreateFolder === true;
    const isListed = state.listing.status === 'complete' || state.listing.status === 'partial';
    if (!canCreate || !isListed) {
      return;
    }
    if (state.view === 'columns') {
      void model.dispatch('setView', { view: 'list' });
      showToast(text.columnsNoRename);
    }
    void model.dispatch('setQuery', { query: '' });
    const names = state.listing.entries.map((entry) => entry.name);
    isOpenRef.current = true;
    setDraft({ name: defaultFolderName(text.untitledFolder, names) });
  };
  const finish = (outcome: FolderOutcome): void => {
    if (!isOpenRef.current) {
      return;
    }
    isOpenRef.current = false;
    setDraft(null);
    if (outcome.isByKeyboard) {
      props.focusContent();
    }
    if (outcome.isSaved) {
      void model.dispatch('createFolder', { name: outcome.name }).then((result) => {
        if (result.status === 'created') {
          showToast(formatMessage(text.folderCreated, { name: outcome.name.trim() }));
          return;
        }
        const messages = {
          empty: text.folderNameInvalid,
          'invalid-character': text.folderNameInvalid,
          taken: text.folderNameTaken,
          'not-allowed': undefined,
          'not-ready': undefined,
        } as const;
        const message = messages[result.reason];
        if (message !== undefined) {
          showToast(message);
        }
      });
    }
  };
  return { draft, start, finish };
}
