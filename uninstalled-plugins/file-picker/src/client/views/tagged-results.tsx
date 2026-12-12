// 左栏点了标签时的内容区（需求 0060）：带这个标签的文件和文件夹，样子、按键跟搜索结果一样。点一项前往它：文件夹进去，
// 文件进它所在的目录并选中它，在那里交出去
import { formatMessage, type FsEntry } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ICON_SIZE, type EntryImage } from '../models/entry-icons.ts';
import { searchKeyCommand } from '../models/key-table.ts';
import type { TaggedView } from '../models/picker-session.ts';
import { EntryName } from './entry-parts.tsx';
import { entryLook } from './entry-text.ts';
import {
  usePathDisplay,
  useShownIcons,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import { EntryIcon } from './picker-icons.tsx';
import styles from './picker.module.css';

const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
const NOT_CHOSEN = -1;

function entriesOf(tagged: TaggedView | null): readonly FsEntry[] {
  return tagged?.status === 'done' ? tagged.entries : [];
}

/** 标签列表的交互：↑↓ 选，↩ 前往选中的（没选时第一个），Esc 回到目录。换了标签就回到「还没选」。 */
export function useTaggedResults(props: PickerViewProps) {
  const { model, state } = props;
  const tag = state.tagged?.tag ?? null;
  const [active, setActive] = useState<{ tag: string | null; index: number }>({
    tag: null,
    index: NOT_CHOSEN,
  });
  const activeIndex = active.tag === tag ? active.index : NOT_CHOSEN;
  const entries = entriesOf(state.tagged);
  const open = (entry: FsEntry): void => {
    void model.dispatch('goToPath', { input: entry.path });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const command = searchKeyCommand(event, { isPathInput: false });
    if (command === undefined) {
      return;
    }
    event.preventDefault();
    if (command.kind === 'leaveSearch') {
      void model.dispatch('leaveTag', {});
      return;
    }
    if (command.kind === 'moveResult') {
      const index = Math.max(NOT_CHOSEN, Math.min(entries.length - 1, activeIndex + command.delta));
      setActive({ tag, index });
      return;
    }
    const chosen = entries[Math.max(0, activeIndex)];
    if (chosen !== undefined) {
      open(chosen);
    }
  };
  return { activeIndex, open, onKeyDown };
}

function TaggedRow(props: {
  readonly entry: FsEntry;
  readonly image: EntryImage;
  readonly note: string;
  readonly isActive: boolean;
  readonly onOpen: (entry: FsEntry) => void;
}): ReactNode {
  const { entry } = props;
  return (
    <div
      role={OPTION_ROLE}
      aria-label={entry.name}
      aria-selected={props.isActive}
      title={props.note}
      className={joinClassNames(styles.resultRow, props.isActive && styles.selected)}
      onClick={() => props.onOpen(entry)}
    >
      <EntryIcon entry={entry} look={entryLook(entry)} image={props.image} />
      <EntryName name={entry.name} />
      <span className={styles.resultNote}>{props.note}</span>
    </div>
  );
}

interface TaggedProps extends PickerViewProps {
  readonly tagged: TaggedView;
  readonly activeIndex: number;
  readonly onOpen: (entry: FsEntry) => void;
}

function TaggedBody(
  props: TaggedProps & { readonly iconFor: (path: string) => EntryImage },
): ReactNode {
  const { tagged } = props;
  const { text, locale } = useTextContext();
  const showPath = usePathDisplay(props.state);
  if (tagged.status === 'loading') {
    return null;
  }
  if (tagged.status === 'failed') {
    return <div className={styles.resultEmpty}>{text.taggedFailed}</div>;
  }
  if (tagged.entries.length === 0) {
    return <div className={styles.resultEmpty}>{text.nothingTagged}</div>;
  }
  return (
    <>
      {tagged.entries.map((entry, index) => (
        <TaggedRow
          key={entry.path}
          entry={entry}
          image={props.iconFor(entry.path)}
          note={showPath(entry.path)}
          isActive={index === props.activeIndex}
          onOpen={props.onOpen}
        />
      ))}
      {tagged.isTruncated ? (
        <div className={styles.resultEmpty}>
          {formatMessage(text.taggedTruncated, {
            count: new Intl.NumberFormat(locale).format(tagged.entries.length),
          })}
        </div>
      ) : null}
    </>
  );
}

/** 带这个标签的项；每一项前面是真实图标（最多 500 项，都要，分几批问）。 */
export function TaggedResults(props: TaggedProps): ReactNode {
  const { tagged } = props;
  const { text } = useTextContext();
  const iconFor = useShownIcons(
    { ...props, size: ICON_SIZE.small },
    entriesOf(tagged).map((entry) => entry.path),
  );
  const heading = formatMessage(text.taggedResults, { tag: tagged.tag });
  return (
    <div
      role={LISTBOX_ROLE}
      aria-label={heading}
      className={joinClassNames(styles.results, subtleScrollbar)}
    >
      <div className={styles.resultHeading}>
        {heading}
        {tagged.status === 'loading' ? <span className={styles.spinner} /> : null}
      </div>
      <TaggedBody {...props} iconFor={iconFor} />
    </div>
  );
}
