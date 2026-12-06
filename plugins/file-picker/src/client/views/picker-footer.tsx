// 底栏：筛选下拉（有筛选时）、一句话写清会选到什么（选不了时写原因）、取消、主按钮（选多个文件时带个数）
import { formatMessage } from '@openatelier/sdk';
import { joinClassNames, useDisplayText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { PickerState } from '../models/picker-session.ts';
import { formatCount } from './entry-text.ts';
import { usePathDisplay, useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { Glyph, GLYPH } from './picker-icons.tsx';
import styles from './picker.module.css';

const BUTTON_TYPE = 'button';
const SPACE = ' ';
const STATUS_ROLE = 'status';
// 下拉里「所有文件」那一项的值；别的是筛选的下标
const ALL_FILES = 'all';

type Text = ReturnType<typeof useTextContext>['text'];

/** 不能按主按钮的原因；能按时是 `undefined`。没选中算不上警告，别的原因用警告色。 */
function blockerText(
  state: PickerState,
  context: { readonly text: Text; readonly display: ReturnType<typeof useDisplayText> },
): { readonly message: string; readonly isWarning: boolean } | undefined {
  const { blocker } = state.target;
  const { text } = context;
  if (blocker === undefined) {
    return undefined;
  }
  if (blocker.kind === 'nothing-picked') {
    const byMode = {
      directory: text.readingRow,
      file: text.pickOneFile,
      files: text.pickSomeFiles,
    } as const;
    return { message: byMode[state.options.mode], isWarning: false };
  }
  if (blocker.kind === 'unreadable') {
    return { message: formatMessage(text.unreadable, { name: blocker.name }), isWarning: true };
  }
  const reason = context.display(blocker.reason);
  return { message: formatMessage(text.disabled, { name: blocker.name, reason }), isWarning: true };
}

/** 交出去的那个目录叫什么：现在这个目录用后台给的名字，选中的用那一项的名字。 */
function pickedName(state: PickerState): string {
  const [path] = state.target.paths;
  if (state.target.isCurrentDirectory) {
    return state.listing.segments.at(-1)?.label ?? path ?? '';
  }
  // 选中的项可能被搜索筛掉了、或者在展开的文件夹里：先找显示着的行，再找当前目录
  const entry =
    state.rows.find((row) => row.entry.path === path)?.entry ??
    state.listing.entries.find((each) => each.path === path);
  return entry?.name ?? path ?? '';
}

function Status(props: { readonly state: PickerState }): ReactNode {
  const { state } = props;
  const { text, locale } = useTextContext();
  const display = useDisplayText();
  const showPath = usePathDisplay(state);
  const blocker = blockerText(state, { text, display });
  if (blocker !== undefined) {
    return (
      <span className={joinClassNames(styles.status, blocker.isWarning && styles.statusWarning)}>
        {blocker.message}
      </span>
    );
  }
  const { paths, isCurrentDirectory } = state.target;
  const [first = ''] = paths;
  if (state.options.mode === 'directory') {
    return (
      <span className={styles.status}>
        <span>{formatMessage(text.willPick, { action: display(state.options.confirmLabel) })}</span>
        <span className={styles.statusName}>{pickedName(state)}</span>
        {SPACE}
        <span className={styles.statusPath}>{showPath(first)}</span>
        {isCurrentDirectory ? <span>{text.currentDirectory}</span> : null}
      </span>
    );
  }
  return (
    <span className={styles.status}>
      <span>{formatMessage(text.pickedFiles, { count: formatCount(paths.length, locale) })}</span>
      {paths.length === 1 ? <span>{text.pickedFileSeparator}</span> : null}
      {paths.length === 1 ? <span className={styles.statusPath}>{showPath(first)}</span> : null}
    </span>
  );
}

function FilterSelect(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const display = useDisplayText();
  const filters = state.options.filters ?? [];
  if (filters.length === 0 || state.options.mode === 'directory') {
    return null;
  }
  return (
    <select
      className={styles.filterSelect}
      aria-label={text.filter}
      value={state.filterIndex === null ? ALL_FILES : String(state.filterIndex)}
      onChange={(event) => {
        const { value } = event.target;
        void model.dispatch('setFilter', { index: value === ALL_FILES ? null : Number(value) });
      }}
    >
      {filters.map((filter, index) => (
        <option key={String(index)} value={String(index)}>
          {display(filter.label)}
        </option>
      ))}
      <option value={ALL_FILES}>{text.allFiles}</option>
    </select>
  );
}

/** 底栏。`onNewFolder` 是「新建文件夹」按钮（调用方允许时才有）。 */
export function PickerFooter(
  props: PickerViewProps & { readonly onNewFolder: () => void },
): ReactNode {
  const { model, state } = props;
  const { text, locale } = useTextContext();
  const display = useDisplayText();
  const count = state.target.paths.length;
  const label = display(state.options.confirmLabel);
  const confirmLabel =
    state.options.mode === 'files' && count > 1
      ? formatMessage(text.confirmWithCount, { label, count: formatCount(count, locale) })
      : label;
  return (
    <footer className={styles.footer}>
      {state.options.allowCreateFolder === true ? (
        <button type={BUTTON_TYPE} className={styles.footerButton} onClick={props.onNewFolder}>
          <Glyph name={GLYPH.newFolder} />
          {text.newFolder}
        </button>
      ) : null}
      <FilterSelect model={model} state={state} />
      <span role={STATUS_ROLE} className={styles.status}>
        <Status state={state} />
      </span>
      <button
        type={BUTTON_TYPE}
        className={styles.footerButton}
        onClick={() => void model.dispatch('cancel', {})}
      >
        {text.cancel}
      </button>
      <button
        type={BUTTON_TYPE}
        className={joinClassNames(styles.footerButton, styles.confirmButton)}
        disabled={state.target.blocker !== undefined}
        onClick={() => void model.dispatch('confirm', {})}
      >
        {confirmLabel}
      </button>
    </footer>
  );
}
