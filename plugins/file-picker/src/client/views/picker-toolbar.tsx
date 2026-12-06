// 工具栏：返回、前进、上一级；当前目录名（点开是一列上级目录）；图标 / 列表 / 分栏；排序菜单；显示隐藏文件；搜索框
import type { FsSort } from '@openatelier/sdk';
import { joinClassNames, useShortcutLabel, withShortcutLabel } from '@openatelier/ui';
import { useEffect, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { PickerView as PickerViewName } from '../models/key-table.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { Glyph, GLYPH, type GlyphName } from './picker-icons.tsx';
import styles from './picker.module.css';

const BUTTON_TYPE = 'button';
const MENU_ROLE = 'menu';
const MENU_ITEM_ROLE = 'menuitemradio';
const TOOLBAR_ROLE = 'toolbar';
const SEARCH_TYPE = 'search';
const ESCAPE = 'Escape';
const SORT_KEYS: readonly FsSort['by'][] = ['name', 'mtime', 'size', 'kind'];
const DIRECTIONS: readonly FsSort['dir'][] = ['asc', 'desc'];
// 选择器声明的快捷键的 id（index.ts），按钮提示上写它们的键
const SHORTCUT = {
  goBack: 'goBack',
  goForward: 'goForward',
  goUp: 'goUp',
  viewIcons: 'viewIcons',
  viewList: 'viewList',
  viewColumns: 'viewColumns',
  toggleHidden: 'toggleHidden',
} as const;
const VIEWS: readonly { readonly view: PickerViewName; readonly glyph: GlyphName }[] = [
  { view: 'icons', glyph: 'grid' },
  { view: 'list', glyph: 'list' },
  { view: 'columns', glyph: 'columns' },
];

type Text = ReturnType<typeof useTextContext>['text'];

/** 一个弹出菜单开没开：点菜单外面、按 Esc 关掉（Esc 处理了就 preventDefault，选择器不跟着关）。 */
function useMenu(anchor: HTMLElement | null) {
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    if (!isOpen || anchor === null) {
      return undefined;
    }
    const closeOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !anchor.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [isOpen, anchor]);
  const closeOnEscape = (event: KeyboardEvent): void => {
    if (event.key === ESCAPE) {
      event.preventDefault();
      setOpen(false);
    }
  };
  return {
    isOpen,
    toggle: () => setOpen((was) => !was),
    close: () => setOpen(false),
    closeOnEscape,
  };
}

function ToolButton(props: {
  readonly glyph: GlyphName;
  readonly label: string;
  /** 这个按钮对应的快捷键显示用的字，写进鼠标停上去的提示里。 */
  readonly shortcutLabel?: string | undefined;
  readonly isDisabled?: boolean | undefined;
  readonly isPressed?: boolean | undefined;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <button
      type={BUTTON_TYPE}
      tabIndex={-1}
      className={styles.toolButton}
      aria-label={props.label}
      title={withShortcutLabel(props.label, props.shortcutLabel)}
      aria-pressed={props.isPressed}
      disabled={props.isDisabled}
      onClick={props.onPress}
    >
      <Glyph name={props.glyph} />
    </button>
  );
}

function MenuItem(props: {
  readonly label: string;
  readonly isChecked: boolean;
  readonly glyph?: GlyphName | undefined;
  readonly onPick: () => void;
}): ReactNode {
  return (
    <button
      type={BUTTON_TYPE}
      role={MENU_ITEM_ROLE}
      aria-checked={props.isChecked}
      className={styles.menuItem}
      onClick={props.onPick}
    >
      <span className={styles.menuCheck}>
        {props.isChecked ? <Glyph name={GLYPH.check} /> : null}
      </span>
      {props.glyph === undefined ? null : <Glyph name={props.glyph} />}
      {props.label}
    </button>
  );
}

/** 当前目录名，点开是一列上级目录（跟访达标题栏一样），点一级进那一级。 */
function AncestorsMenu(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const menu = useMenu(anchor);
  const { segments } = state.listing;
  const current = segments.at(-1);
  const ancestors = segments.slice(0, -1).toReversed();
  return (
    <div ref={setAnchor} className={styles.menuAnchor} onKeyDown={menu.closeOnEscape}>
      <button
        type={BUTTON_TYPE}
        tabIndex={-1}
        className={styles.crumb}
        aria-label={text.ancestors}
        aria-expanded={menu.isOpen}
        disabled={ancestors.length === 0}
        onClick={menu.toggle}
      >
        <span className={styles.crumbLabel}>{current?.label}</span>
        <Glyph name={GLYPH.down} />
      </button>
      {menu.isOpen ? (
        <div role={MENU_ROLE} aria-label={text.ancestors} className={styles.menu}>
          {ancestors.map((segment, index) => (
            <MenuItem
              key={segment.path}
              label={segment.label}
              glyph={index === ancestors.length - 1 ? GLYPH.disk : GLYPH.folder}
              isChecked={false}
              onPick={() => {
                menu.close();
                void model.dispatch('enter', { path: segment.path });
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function sortLabel(by: FsSort['by'], text: Text): string {
  const labels = {
    name: text.columnName,
    mtime: text.columnModified,
    size: text.columnSize,
    kind: text.columnKind,
  } as const;
  return labels[by];
}

/** 排序菜单：名称、修改日期、大小、种类，升序、降序；当前的打勾。 */
function SortMenu(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const menu = useMenu(anchor);
  const setOrder = (order: FsSort): void => {
    menu.close();
    void model.dispatch('setOrder', { order });
  };
  return (
    <div ref={setAnchor} className={styles.menuAnchor} onKeyDown={menu.closeOnEscape}>
      <button
        type={BUTTON_TYPE}
        tabIndex={-1}
        className={styles.toolButton}
        aria-label={text.sort}
        title={text.sort}
        aria-expanded={menu.isOpen}
        onClick={menu.toggle}
      >
        <Glyph name={GLYPH.sort} />
      </button>
      {menu.isOpen ? (
        <div
          role={MENU_ROLE}
          aria-label={text.sort}
          className={joinClassNames(styles.menu, styles.menuRight)}
        >
          {SORT_KEYS.map((by) => (
            <MenuItem
              key={by}
              label={sortLabel(by, text)}
              isChecked={state.order.by === by}
              onPick={() => setOrder({ by, dir: state.order.dir })}
            />
          ))}
          <div className={styles.menuSeparator} />
          {DIRECTIONS.map((dir) => (
            <MenuItem
              key={dir}
              label={dir === 'asc' ? text.ascending : text.descending}
              isChecked={state.order.dir === dir}
              onPick={() => setOrder({ by: state.order.by, dir })}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 搜索框：打字筛当前目录；有字时右边一个清空按钮。键盘交给 `onKeyDown`（`Esc` 先清空再回到列表）。 */
function SearchBox(
  props: PickerViewProps & {
    readonly inputRef: Ref<HTMLInputElement>;
    readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  },
): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  return (
    <span className={styles.search}>
      <Glyph name={GLYPH.search} />
      <input
        ref={props.inputRef}
        type={SEARCH_TYPE}
        className={styles.searchInput}
        aria-label={text.search}
        placeholder={text.searchPlaceholder}
        spellCheck={false}
        autoComplete={OFF}
        value={state.query}
        onKeyDown={props.onKeyDown}
        onChange={(event) => void model.dispatch('setQuery', { query: event.target.value })}
      />
      {state.query === '' ? null : (
        <button
          type={BUTTON_TYPE}
          tabIndex={-1}
          className={styles.searchClear}
          aria-label={text.clearSearch}
          onClick={() => void model.dispatch('setQuery', { query: '' })}
        >
          <Glyph name={GLYPH.close} />
        </button>
      )}
    </span>
  );
}

const OFF = 'off';

function viewLabel(view: PickerViewName, text: Text): string {
  const labels = { icons: text.viewIcons, list: text.viewList, columns: text.viewColumns } as const;
  return labels[view];
}

/** 返回、前进、上一级，没有可去的变灰。 */
function NavigationButtons(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const backKey = useShortcutLabel(SHORTCUT.goBack);
  const forwardKey = useShortcutLabel(SHORTCUT.goForward);
  const upKey = useShortcutLabel(SHORTCUT.goUp);
  const dispatch = (command: 'goBack' | 'goForward' | 'goUp') => () =>
    void model.dispatch(command, {});
  return (
    <>
      <ToolButton
        glyph={GLYPH.back}
        label={text.back}
        shortcutLabel={backKey}
        isDisabled={state.back.length === 0}
        onPress={dispatch('goBack')}
      />
      <ToolButton
        glyph={GLYPH.forward}
        label={text.forward}
        shortcutLabel={forwardKey}
        isDisabled={state.forward.length === 0}
        onPress={dispatch('goForward')}
      />
      <ToolButton
        glyph={GLYPH.up}
        label={text.up}
        shortcutLabel={upKey}
        isDisabled={state.listing.parent === null}
        onPress={dispatch('goUp')}
      />
    </>
  );
}

/** 工具栏。 */
export function PickerToolbar(
  props: PickerViewProps & {
    readonly searchRef: Ref<HTMLInputElement>;
    readonly onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  },
): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const viewKeys = {
    icons: useShortcutLabel(SHORTCUT.viewIcons),
    list: useShortcutLabel(SHORTCUT.viewList),
    columns: useShortcutLabel(SHORTCUT.viewColumns),
  };
  const hiddenKey = useShortcutLabel(SHORTCUT.toggleHidden);
  return (
    <div role={TOOLBAR_ROLE} className={styles.toolbar}>
      <NavigationButtons model={model} state={state} />
      <AncestorsMenu model={model} state={state} />
      <span className={styles.spacer} />
      <div className={styles.viewSwitch}>
        {VIEWS.map(({ view, glyph }) => (
          <ToolButton
            key={view}
            glyph={glyph}
            label={viewLabel(view, text)}
            shortcutLabel={viewKeys[view]}
            isPressed={state.view === view}
            onPress={() => void model.dispatch('setView', { view })}
          />
        ))}
      </div>
      <SortMenu model={model} state={state} />
      <ToolButton
        glyph={state.shouldShowHidden ? GLYPH.eye : GLYPH.eyeOff}
        label={state.shouldShowHidden ? text.hideHidden : text.showHidden}
        shortcutLabel={hiddenKey}
        isPressed={state.shouldShowHidden}
        onPress={() =>
          void model.dispatch('setShowHidden', { shouldShowHidden: !state.shouldShowHidden })
        }
      />
      <SearchBox
        model={model}
        state={state}
        inputRef={props.searchRef}
        onKeyDown={props.onSearchKeyDown}
      />
    </div>
  );
}
