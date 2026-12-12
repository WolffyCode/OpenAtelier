import {
  formatMessage,
  type CatalogedShortcut,
  type KeyboardSettings,
  type ModelHandleOf,
  type ShortcutGroup,
} from '@openatelier/sdk';
import {
  ChangedDot,
  Icon,
  joinClassNames,
  KeyCap,
  SettingsList,
  SettingsListItem,
  SettingsPane,
  SettingsTable,
  SettingsTableDetail,
  SettingsTableRow,
  SettingsTitle,
  useDisplayText,
  useIsOpenNext,
  useKeyboardSettings,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useId, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import { isChanged } from '../models/shortcut-rules.ts';
import {
  keyLabelsOf,
  SHORTCUT_GROUP_KIND,
  type createShortcutGroupModel,
  type shortcutOwnersModelOf,
} from '../models/shortcuts.ts';
import { ConfigProblems } from './config-notices.tsx';
import { ShortcutEditor } from './shortcut-editor.tsx';
import styles from './settings-views.module.css';

type OwnersHandle = ModelHandleOf<ReturnType<typeof shortcutOwnersModelOf>>;
type GroupHandle = ModelHandleOf<ReturnType<typeof createShortcutGroupModel>>;

// 速查那张卡比这宽时排成块，窄的时候是列表（需求 0081）：只看它自己的宽度
const SHEET_MIN_WIDTH = 480;
// 速查每块最多列几条，多的点块看全部
const SHEET_ROWS = 6;
const PLAIN_BUTTON = 'button';
const SEE_ALL_ICON = 'chevron-right';
const SEE_ALL_ICON_SIZE = 13;
const KEY_SEPARATOR = ' ';

function KeyLabels(props: { readonly labels: readonly string[] }): ReactNode {
  const text = useText(messages);
  if (props.labels.length === 0) {
    return text.unused;
  }
  return props.labels.map((label) => <KeyCap key={label}>{label}</KeyCap>);
}

/** 一条快捷键在哪生效的一句话：外壳的按它的层，组件的是它有焦点时，弹层的是它开着时。 */
function useWhereItWorks(): (shortcut: CatalogedShortcut, group: ShortcutGroup) => string {
  const text = useText(messages);
  const display = useDisplayText();
  return ({ layer }, group) => {
    const name = display(group.title);
    const sentences = {
      global: text.activeEverywhere,
      card: text.activeOnCard,
      content: formatMessage(text.activeWhenFocused, { name }),
      popup: formatMessage(text.activeWhenOpen, { name }),
    };
    return sentences[layer];
  };
}

function changedCountOf(groups: readonly ShortcutGroup[], keyboard: KeyboardSettings): number {
  return groups
    .flatMap(({ shortcuts }) => shortcuts)
    .filter((shortcut) => isChanged(shortcut, keyboard)).length;
}

/** 速查里的一处：点标题看这一处的全部，点一条看全部、那一条亮一下。 */
function SheetBlock(props: {
  readonly group: ShortcutGroup;
  readonly model: OwnersHandle;
}): ReactNode {
  const { group, model } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const whereItWorks = useWhereItWorks();
  const titleId = useId();
  const title = display(group.title);
  const shown = group.shortcuts.slice(0, SHEET_ROWS);
  const hiddenCount = group.shortcuts.length - shown.length;
  const open = (row?: string): void => {
    void model.dispatch('open', { owner: group.owner, ...(row === undefined ? {} : { row }) });
  };
  return (
    <section className={styles.block} aria-labelledby={titleId}>
      <button
        type={PLAIN_BUTTON}
        className={styles.blockHead}
        aria-label={title}
        onClick={() => open()}
      >
        <h3 id={titleId}>{title}</h3>
        <span className={styles.blockWhen}>
          {group.shortcuts[0] === undefined ? null : whereItWorks(group.shortcuts[0], group)}
        </span>
        <span className={styles.seeAll}>
          {text.seeAll}
          <Icon name={SEE_ALL_ICON} size={SEE_ALL_ICON_SIZE} />
        </span>
      </button>
      {shown.map((shortcut) => (
        <button
          key={shortcut.id}
          type={PLAIN_BUTTON}
          className={styles.blockRow}
          onClick={() => open(shortcut.id)}
        >
          <span className={styles.blockRowTitle}>
            {display(shortcut.title)}
            {isChanged(shortcut, keyboard) ? <ChangedDot label={text.changed} /> : null}
          </span>
          <span>
            <KeyLabels labels={keyLabelsOf(shortcut, keyboard)} />
          </span>
        </button>
      ))}
      {hiddenCount > 0 ? (
        <div className={styles.more}>{formatMessage(text.moreShortcuts, { n: hiddenCount })}</div>
      ) : null}
    </section>
  );
}

/** 窄的时候：按所属分的列表，里面有改过的就有点。 */
function OwnerList(props: { readonly model: OwnersHandle }): ReactNode {
  const { groups } = useModelState(props.model);
  const text = useText(messages);
  const display = useDisplayText();
  const isOpenNext = useIsOpenNext();
  const keyboard = useKeyboardSettings();
  return (
    <SettingsPane>
      <SettingsTitle title={text.shortcuts} />
      <SettingsList>
        {groups.map((group) => (
          <SettingsListItem
            key={group.owner}
            title={display(group.title)}
            isCurrent={isOpenNext(SHORTCUT_GROUP_KIND, { owner: group.owner })}
            onSelect={() => void props.model.dispatch('open', { owner: group.owner })}
          >
            {changedCountOf([group], keyboard) > 0 ? <ChangedDot label={text.changed} /> : null}
          </SettingsListItem>
        ))}
      </SettingsList>
    </SettingsPane>
  );
}

/**
 * 「快捷键」起始那张卡（需求 0081）：宽的时候是各处并排的速查，窄的时候（右边开着一处的表）是按所属分的列表。
 */
export function ShortcutOwnersView(props: ViewProps<OwnersHandle>): ReactNode {
  const { groups } = useModelState(props.model);
  const text = useText(messages);
  const keyboard = useKeyboardSettings();
  if (props.size.width < SHEET_MIN_WIDTH) {
    return <OwnerList model={props.model} />;
  }
  const summary = formatMessage(text.sheetSummary, {
    places: groups.length,
    count: groups.reduce((count, { shortcuts }) => count + shortcuts.length, 0),
    changed: changedCountOf(groups, keyboard),
  });
  return (
    <SettingsPane>
      <SettingsTitle title={text.shortcuts} aside={summary} />
      <div className={styles.sheet}>
        {groups.map((group) => (
          <SheetBlock key={group.owner} group={group} model={props.model} />
        ))}
      </div>
    </SettingsPane>
  );
}

/** 表里一条的来源：默认，或者改过、原来是什么。 */
function Source(props: { readonly shortcut: CatalogedShortcut }): ReactNode {
  const keyboard = useKeyboardSettings();
  const text = useText(messages);
  if (!isChanged(props.shortcut, keyboard)) {
    return <span className={styles.source}>{text.sourceDefault}</span>;
  }
  const defaults = keyLabelsOf(props.shortcut, { ...keyboard, overrides: {} });
  const labels = defaults.length === 0 ? text.unused : defaults.join(KEY_SEPARATOR);
  return (
    <span className={joinClassNames(styles.source, styles.sourceChanged)}>
      {formatMessage(text.sourceChanged, { keys: labels })}
    </span>
  );
}

/** 表里的一条，正在改它时下面展开改键。 */
function ShortcutTableRows(props: {
  readonly model: GroupHandle;
  readonly group: ShortcutGroup;
  readonly shortcut: CatalogedShortcut;
}): ReactNode {
  const { model, group, shortcut } = props;
  const { revealed, editing } = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const whereItWorks = useWhereItWorks();
  const title = display(shortcut.title);
  const isEditing = editing?.id === shortcut.id;
  return (
    <>
      <SettingsTableRow revealCount={revealCountOf(revealed, shortcut.id)} isCurrent={isEditing}>
        <td>{title}</td>
        <td>
          <button
            type={PLAIN_BUTTON}
            className={styles.keysCell}
            aria-label={formatMessage(text.editKeysOf, { title })}
            aria-expanded={isEditing}
            onClick={() => void model.dispatch('edit', { id: shortcut.id })}
          >
            <KeyLabels labels={keyLabelsOf(shortcut, keyboard)} />
          </button>
        </td>
        <td className={styles.muted}>{whereItWorks(shortcut, group)}</td>
        <td>
          <Source shortcut={shortcut} />
        </td>
      </SettingsTableRow>
      {isEditing && editing !== null ? (
        <SettingsTableDetail>
          <ShortcutEditor model={model} editing={editing} />
        </SettingsTableDetail>
      ) : null}
    </>
  );
}

/** 一处的全部快捷键排成表；点一条的键在它下面展开改（需求 0081）。 */
export function ShortcutGroupView(props: ViewProps<GroupHandle>): ReactNode {
  const { model } = props;
  const { group, problems } = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  if (group === null) {
    return (
      <SettingsPane>
        <SettingsTitle title={text.shortcuts} aside={text.groupGone} />
      </SettingsPane>
    );
  }
  const title = display(group.title);
  const summary = formatMessage(text.groupSummary, {
    count: group.shortcuts.length,
    changed: changedCountOf([group], keyboard),
  });
  const columns = [text.columnAction, text.columnKeys, text.columnWhen, text.columnSource];
  return (
    <SettingsPane>
      <SettingsTitle title={title} aside={summary} />
      <ConfigProblems problems={problems} />
      <SettingsTable label={title} columns={columns}>
        {group.shortcuts.map((shortcut) => (
          <ShortcutTableRows key={shortcut.id} model={model} group={group} shortcut={shortcut} />
        ))}
      </SettingsTable>
    </SettingsPane>
  );
}
