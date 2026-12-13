import {
  formatMessage,
  formatShortcut,
  shortcutCapsOf,
  shortcutOf,
  type CatalogedShortcut,
  type KeyboardPlatform,
  type KeyPress,
  type ShortcutGroup,
} from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  KeyCap,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  useDisplayText,
  useKeyboardSettings,
  useModelState,
  useShortcutRecorder,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { messages } from '../messages.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import { isChanged, keysOf } from '../models/shortcut-rules.ts';
import {
  changedIdsOf,
  isTextShown,
  shortcutSectionsOf,
  visibleGroupsOf,
  type ShortcutFilter,
  type ShortcutWhen,
} from '../models/shortcuts.ts';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';
import {
  KeyCaps,
  ShortcutEditLine,
  ShortcutKeys,
  type ShortcutsHandle,
} from './shortcut-editor.tsx';
import styles from './shortcut-views.module.css';

type Text = ReturnType<typeof messages.pick>;
type MessageKey = keyof Text;

const PLAIN_BUTTON = 'button';
const IMAGE_ROLE = 'img';
const ESCAPE = 'Escape';
const AUTOCOMPLETE_OFF = 'off';
const SEARCH_ICON = 'search';
const KEYBOARD_ICON = 'keyboard';
const STOP_ICON = 'x';
const INFO_ICON = 'info';
const TOOL_ICON_SIZE = 15;
const SMALL_ICON_SIZE = 12;
const GROUP_ATTRIBUTE = 'data-shortcut-group';
const GROUP_SELECTOR = `[${GROUP_ATTRIBUTE}]`;
// 手势那一组在索引里的 id：不会跟组件的类型 id、外壳的 `shell` 撞
const GESTURES_ID = 'gestures';
// 一组的顶滚到过滤框下面这么近就算当前组；点索引滚过去时离过滤框留这么多
const SPY_SLACK = 24;
const JUMP_GAP = 8;
// 滚到离底不到这么多就算滚到底了（小数像素对不齐）
const END_SLACK = 2;
const SCROLLING_OVERFLOWS: ReadonlySet<string> = new Set(['auto', 'scroll']);
// 「⌘ + 拖」的 ⌘ 照这个系统的「Mod」写：Mac 是 ⌘，别的是 Ctrl
const MOD_PROBE = 'Mod+A';

/** 手势和滚轮（设置稿第 4.3 节）：只列不改；⌃ 点一下出右键菜单只有 Mac 有。 */
interface Gesture {
  readonly input: MessageKey;
  readonly action: MessageKey;
  readonly isMacOnly?: true;
}

const GESTURES: readonly Gesture[] = [
  { input: 'gestureDragBlank', action: 'gesturePanCanvas' },
  { input: 'gestureMiddleDrag', action: 'gesturePanCanvas' },
  { input: 'gestureModDrag', action: 'gesturePanOnCard' },
  { input: 'gestureModWheel', action: 'gestureZoom' },
  { input: 'gestureControlClick', action: 'gestureContextMenu', isMacOnly: true },
];

/** 一个手势写成的字：按什么、做什么。 */
interface GestureLine {
  readonly id: string;
  readonly input: string;
  readonly action: string;
}

function gestureLinesOf(text: Text, platform: KeyboardPlatform): readonly GestureLine[] {
  const mod = shortcutCapsOf(MOD_PROBE, platform)[0] ?? '';
  return GESTURES.filter(({ isMacOnly }) => isMacOnly !== true || platform === 'mac').map(
    ({ input, action }) => ({
      id: input,
      input: formatMessage(text[input], { mod }),
      action: text[action],
    }),
  );
}

/** 一小节什么时候管用的一句话。 */
function whenSentenceOf(when: ShortcutWhen, groupTitle: string, text: Text): string {
  const sentences: Readonly<Record<ShortcutWhen, string>> = {
    global: text.activeEverywhere,
    card: text.activeOnCard,
    settings: text.activeInSettings,
    content: formatMessage(text.activeWhenFocused, { name: groupTitle }),
    popup: formatMessage(text.activeWhenOpen, { name: groupTitle }),
  };
  return sentences[when];
}

// 往上找真正在滚的那一层：设置一页的第一层是整层一起滚，不一定是内容区自己
function scrollerOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const isScrolling = SCROLLING_OVERFLOWS.has(getComputedStyle(parent).overflowY);
    if (isScrolling && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
  }
  return null;
}

function isScrolledToEnd(list: HTMLElement | null): boolean {
  const scroller = list === null ? null : scrollerOf(list);
  if (scroller === null) {
    return false;
  }
  return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - END_SLACK;
}

function groupElementsOf(list: HTMLElement | null): readonly HTMLElement[] {
  return list === null ? [] : [...list.querySelectorAll<HTMLElement>(GROUP_SELECTOR)];
}

/**
 * 索引跟着滚动亮当前那组：顶已经滚到过滤框下面的最后一组；点索引滚过去，顶停在过滤框下面。
 */
function useGroupSpy(
  listRef: RefObject<HTMLElement | null>,
  toolsRef: RefObject<HTMLElement | null>,
): { readonly current: string | null; readonly jump: (id: string) => void } {
  const [current, setCurrent] = useState<string | null>(null);
  const lineOf = useCallback(
    () => toolsRef.current?.getBoundingClientRect().bottom ?? 0,
    [toolsRef],
  );
  const spy = useCallback(() => {
    const line = lineOf() + SPY_SLACK;
    const groups = groupElementsOf(listRef.current);
    const passed = groups.filter((group) => group.getBoundingClientRect().top <= line);
    // 滚到底了：最后几组短，顶到不了过滤框下面，这时亮最后一组
    const shown = isScrolledToEnd(listRef.current) ? groups.at(-1) : (passed.at(-1) ?? groups[0]);
    setCurrent(shown?.getAttribute(GROUP_ATTRIBUTE) ?? null);
  }, [listRef, lineOf]);
  useEffect(() => {
    // 滚动事件不冒泡，在捕获时听：不管是哪一层在滚
    document.addEventListener('scroll', spy, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', spy, { capture: true });
  }, [spy]);
  // 滤了、改了以后各组挪了位置，每画一次都重看一遍（一样就不会再画）
  useEffect(spy);
  const jump = (id: string): void => {
    const group = groupElementsOf(listRef.current).find(
      (each) => each.getAttribute(GROUP_ATTRIBUTE) === id,
    );
    const scroller = group === undefined ? null : scrollerOf(group);
    if (group === undefined || scroller === null) {
      return;
    }
    scroller.scrollTop += group.getBoundingClientRect().top - lineOf() - JUMP_GAP;
    setCurrent(id);
  };
  return { current, jump };
}

/** 「按键找」在等用户按：按下的键交给模型，Esc 不找了。 */
function KeyFindRecorder(props: { readonly model: ShortcutsHandle }): ReactNode {
  const { model } = props;
  const text = useText(messages);
  const handlePress = useCallback(
    (press: KeyPress) => {
      const key = shortcutOf(press);
      if (key === ESCAPE) {
        void model.dispatch('filter', { query: '' });
      } else if (key !== undefined) {
        void model.dispatch('filterByKey', { key });
      }
    },
    [model],
  );
  useShortcutRecorder(handlePress);
  return (
    <span className={joinClassNames(styles.filterFound, styles.filterPrompt)}>
      {text.pressKeyToFind}
    </span>
  );
}

/** 按键找：等用户按时外框呼吸，按到了写出这个键；旁边「不按键找了」回到按名字滤。 */
function KeyFindBox(props: {
  readonly model: ShortcutsHandle;
  /** 按到的键；还在等用户按是 `null`。 */
  readonly found: string | null;
}): ReactNode {
  const { model, found: key } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  return (
    <div className={joinClassNames(styles.filter, key === null && styles.filterRecording)}>
      <Icon name={KEYBOARD_ICON} size={TOOL_ICON_SIZE} />
      {key === null ? (
        <KeyFindRecorder model={model} />
      ) : (
        <span className={styles.filterFound}>
          <KeyCaps caps={shortcutCapsOf(key, platform)} />
          {text.usingKey}
        </span>
      )}
      <button
        type={PLAIN_BUTTON}
        className={styles.toggle}
        aria-pressed
        onClick={() => void model.dispatch('filter', { query: '' })}
      >
        <Icon name={STOP_ICON} size={SMALL_ICON_SIZE} />
        {text.stopFindByKey}
      </button>
    </div>
  );
}

/** 按名字或写成组合键滤的框，旁边「按键找」。框里的字自己先记着，模型跟着滤。 */
function WordsFilterBox(props: {
  readonly model: ShortcutsHandle;
  readonly query: string;
}): ReactNode {
  const { model } = props;
  const text = useText(messages);
  const [typed, setTyped] = useState(props.query);
  return (
    <div className={styles.filter}>
      <Icon name={SEARCH_ICON} size={TOOL_ICON_SIZE} />
      <input
        className={styles.filterInput}
        aria-label={text.shortcutFilter}
        placeholder={text.shortcutFilterPlaceholder}
        value={typed}
        spellCheck={false}
        autoComplete={AUTOCOMPLETE_OFF}
        onChange={(event) => {
          const query = event.currentTarget.value;
          setTyped(query);
          void model.dispatch('filter', { query });
        }}
      />
      <button
        type={PLAIN_BUTTON}
        className={styles.toggle}
        aria-pressed={false}
        title={text.findByKeyHint}
        onClick={() => void model.dispatch('findByKey', {})}
      >
        <Icon name={KEYBOARD_ICON} size={SMALL_ICON_SIZE} />
        {text.findByKey}
      </button>
    </div>
  );
}

/**
 * 顶上钉着的过滤框：按名字或写成组合键滤，或者按键找；只滤这一页。搜索跳过来会清掉过滤，框跟着重来（按亮的次数换 key）。
 */
function ShortcutTools(props: {
  readonly model: ShortcutsHandle;
  readonly filter: ShortcutFilter;
  readonly revealCount: number;
  readonly toolsRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { model, filter } = props;
  return (
    <div ref={props.toolsRef} className={styles.tools}>
      {filter.kind === 'key' ? (
        <KeyFindBox model={model} found={filter.key} />
      ) : (
        <WordsFilterBox key={props.revealCount} model={model} query={filter.query} />
      )}
    </div>
  );
}

/** 索引里的一项。 */
interface IndexEntry {
  readonly id: string;
  readonly title: string;
  readonly count: number;
  readonly hasChanged: boolean;
}

/** 左边的索引：各处的名字、条数、有改过的蓝点；底下改过几条、全部恢复默认、数据从哪来。 */
function ShortcutIndex(props: {
  readonly entries: readonly IndexEntry[];
  readonly current: string | null;
  readonly total: number;
  readonly changedCount: number;
  readonly onJump: (id: string) => void;
  readonly onResetAll: () => void;
}): ReactNode {
  const { entries, current, changedCount } = props;
  const text = useText(messages);
  return (
    <div className={styles.side}>
      <nav aria-label={text.shortcutIndex} className={styles.index}>
        {entries.map((entry) => (
          <button
            key={entry.id}
            type={PLAIN_BUTTON}
            className={styles.indexItem}
            aria-current={entry.id === current}
            onClick={() => props.onJump(entry.id)}
          >
            <span className={styles.indexName}>{entry.title}</span>
            {entry.hasChanged ? (
              <span
                role={IMAGE_ROLE}
                aria-label={text.hasChanged}
                title={text.hasChanged}
                className={styles.changedDot}
              />
            ) : null}
            <span className={styles.indexCount}>{entry.count}</span>
          </button>
        ))}
      </nav>
      <div className={styles.foot}>
        <span>{formatMessage(text.shortcutCount, { count: props.total })}</span>
        {changedCount > 0 ? (
          <>
            <span>{formatMessage(text.changedCount, { changed: changedCount })}</span>
            <button type={PLAIN_BUTTON} className={styles.footLink} onClick={props.onResetAll}>
              {text.resetAllShortcuts}
            </button>
          </>
        ) : null}
        <span className={styles.fromCatalog} title={text.fromCatalogHint}>
          <Icon name={INFO_ICON} size={SMALL_ICON_SIZE} />
          {text.fromCatalog}
        </span>
      </div>
    </div>
  );
}

/** 一条快捷键一行：名字，右边键帽；改过左边蓝线、键帽前「恢复默认」；正在改时行下面一句话。 */
function ShortcutRow(props: {
  readonly model: ShortcutsHandle;
  readonly shortcut: CatalogedShortcut;
}): ReactNode {
  const { model, shortcut } = props;
  const { revealed, editing } = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const editingThis = editing?.id === shortcut.id ? editing : null;
  const defaults = keysOf(shortcut, { ...keyboard, overrides: {} }).map((key) =>
    formatShortcut(key, keyboard.platform),
  );
  const defaultText = defaults.length === 0 ? text.unused : defaults.join(` ${text.or} `);
  return (
    <SettingsRow
      title={display(shortcut.title)}
      change={{
        isChanged: isChanged(shortcut, keyboard),
        defaultText,
        onReset: () => void model.dispatch('reset', { id: shortcut.id }),
      }}
      revealCount={revealCountOf(revealed, shortcut.id)}
      detail={
        editingThis === null ? undefined : <ShortcutEditLine model={model} editing={editingThis} />
      }
    >
      <ShortcutKeys model={model} shortcut={shortcut} editing={editingThis} />
    </SettingsRow>
  );
}

/** 右边的一组：组名、几条，下面按什么时候管用分小节，一条一行。 */
function ShortcutGroupBlock(props: {
  readonly model: ShortcutsHandle;
  readonly group: ShortcutGroup;
}): ReactNode {
  const { model, group } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const titleId = useId();
  const title = display(group.title);
  return (
    <section
      className={styles.group}
      aria-labelledby={titleId}
      {...{ [GROUP_ATTRIBUTE]: group.owner }}
    >
      <header className={styles.groupHead}>
        <h2 id={titleId}>{title}</h2>
        <span className={styles.groupNote}>
          {formatMessage(text.shortcutCount, { count: group.shortcuts.length })}
        </span>
      </header>
      {shortcutSectionsOf(group).map((section) => (
        <SettingsSection key={section.when} title={whenSentenceOf(section.when, title, text)}>
          {section.shortcuts.map((shortcut) => (
            <ShortcutRow key={shortcut.id} model={model} shortcut={shortcut} />
          ))}
        </SettingsSection>
      ))}
    </section>
  );
}

/** 手势和滚轮：只列出来，不能改。 */
function GestureBlock(props: { readonly gestures: readonly GestureLine[] }): ReactNode {
  const text = useText(messages);
  const titleId = useId();
  return (
    <section
      className={styles.group}
      aria-labelledby={titleId}
      {...{ [GROUP_ATTRIBUTE]: GESTURES_ID }}
    >
      <header className={styles.groupHead}>
        <h2 id={titleId}>{text.gestures}</h2>
        <span className={styles.groupNote}>{text.gesturesNote}</span>
      </header>
      <SettingsSection>
        {props.gestures.map((gesture) => (
          <SettingsRow key={gesture.id} title={gesture.action}>
            <KeyCap>
              <span className={styles.gesture}>{gesture.input}</span>
            </KeyCap>
          </SettingsRow>
        ))}
      </SettingsSection>
    </section>
  );
}

/** 滤完一条都没有：说没找到，提示还能怎么找。 */
function NothingFound(props: { readonly filter: ShortcutFilter }): ReactNode {
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  const { filter } = props;
  const [title, hint] =
    filter.kind === 'key' && filter.key !== null
      ? [
          formatMessage(text.noShortcutUsing, { key: formatShortcut(filter.key, platform) }),
          text.noShortcutUsingHint,
        ]
      : [
          formatMessage(text.noShortcutNamed, {
            query: filter.kind === 'words' ? filter.query : '',
          }),
          text.noShortcutNamedHint,
        ];
  return (
    <div className={styles.empty}>
      <strong>{title}</strong>
      <span>{hint}</span>
    </div>
  );
}

/**
 * 「系统 › 快捷键」一页（需求 0292，设置稿第 4.3 节）：只有一层。顶上过滤框钉着；左边索引，右边各处一组组列完，最后是只列不改
 * 的手势和滚轮；在键帽上原地改。
 */
export function ShortcutsView(props: ViewProps<ShortcutsHandle>): ReactNode {
  const { model } = props;
  const { groups, problems, revealed, filter, failure } = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const toolsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shownGroups = visibleGroupsOf(groups, filter, { keyboard, textOf: display });
  const gestures = gestureLinesOf(text, keyboard.platform).filter(({ input, action }) =>
    isTextShown([input, action], filter, keyboard.platform),
  );
  const groupEntries = shownGroups.map((group): IndexEntry => ({
    id: group.owner,
    title: display(group.title),
    count: group.shortcuts.length,
    hasChanged: changedIdsOf([group], keyboard).length > 0,
  }));
  const gestureEntries: readonly IndexEntry[] =
    gestures.length === 0
      ? []
      : [{ id: GESTURES_ID, title: text.gestures, count: gestures.length, hasChanged: false }];
  const entries = [...groupEntries, ...gestureEntries];
  const { current, jump } = useGroupSpy(listRef, toolsRef);
  return (
    <SettingsPane isWide>
      <div className={styles.page}>
        <ShortcutTools
          model={model}
          filter={filter}
          revealCount={revealed.count}
          toolsRef={toolsRef}
        />
        <ConfigProblems problems={problems} />
        <SaveFailureNotice failure={failure} />
        <div className={styles.body}>
          <ShortcutIndex
            entries={entries}
            current={current}
            total={groups.reduce((count, { shortcuts }) => count + shortcuts.length, 0)}
            changedCount={changedIdsOf(groups, keyboard).length}
            onJump={jump}
            onResetAll={() => void model.dispatch('resetAll', {})}
          />
          <div ref={listRef}>
            {entries.length === 0 ? <NothingFound filter={filter} /> : null}
            {shownGroups.map((group) => (
              <ShortcutGroupBlock key={group.owner} model={model} group={group} />
            ))}
            {gestures.length === 0 ? null : <GestureBlock gestures={gestures} />}
          </div>
        </div>
      </div>
    </SettingsPane>
  );
}
