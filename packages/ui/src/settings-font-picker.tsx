import { cleanFontName, fontStackOf } from '@openatelier/sdk';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon } from './icons.tsx';
import menuStyles from './popup-menu.module.css';
import styles from './settings-font-picker.module.css';

// 字体下拉框（需求 0104）：能选也能手敲。焦点一直在输入框里，弹层不拿焦点，所以不用 PopupMenu（它开着时拿着键盘焦点），
// 只借它的样式：弹层、每一项、键盘高亮、打勾、说明都是同一份，跟着主题变

/** 字体下拉框里的一个候选。 */
export interface SettingsFontChoice {
  /** 存进配置的字体名。 */
  readonly value: string;
  readonly label: string;
  /** 右边写的一句：它通常在哪儿有。 */
  readonly hint: string;
}

/** 下拉框自己要写的几句话，由调用方按当前语言给。 */
export interface SettingsFontPickerTexts {
  /** 手敲的那一串那一组的名字：「自定义」。 */
  readonly custom: string;
  /** 正在敲、还没存时那一行右边写的：「回车用这一串」。 */
  readonly customTyped: string;
  /** 存着的是手敲的一串时那一行右边写的：「自己输入的」。 */
  readonly customSaved: string;
  /** 展开按钮给读屏的名字。 */
  readonly expand: string;
}

/** {@link SettingsFontPicker} 的参数。 */
export interface SettingsFontPickerProps {
  /** 给读屏的名字。 */
  readonly label: string;
  /** 存着的字体（几个用逗号隔开）；空是默认。 */
  readonly value: string;
  /** 空着时框里写的。 */
  readonly placeholder: string;
  /** 第一项：用默认的字体。 */
  readonly defaultChoice: { readonly label: string; readonly hint: string };
  readonly choices: readonly SettingsFontChoice[];
  /** 默认字体栈：空着时用它，敲了的一串后面也接它。 */
  readonly defaultStack: string;
  /** 候选后面接的通用字族：本机没有这个字体时落成它，跟「默认」那一行长得不一样。 */
  readonly genericFamily: string;
  readonly texts: SettingsFontPickerTexts;
  /** 选了一项、敲完回车或离开，值变了才调；给的是清洗过的。 */
  readonly onChange: (value: string) => void;
}

type EntryKind = 'default' | 'choice' | 'custom';

interface Entry {
  readonly kind: EntryKind;
  readonly value: string;
  readonly label: string;
  readonly hint: string;
}

const COMBOBOX_ROLE = 'combobox';
const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
const GROUP_ROLE = 'group';
const SEPARATOR_ROLE = 'separator';
const NO_AUTOCOMPLETE = 'none';
const AUTOCOMPLETE_OFF = 'off';
const PLAIN_BUTTON = 'button';
const MANUAL_POPOVER = 'manual';
const POPOVER_OPEN = ':popover-open';
const CHECK_MARK = '✓';
const TOGGLE_ICON = 'chevron-down';
const TOGGLE_ICON_SIZE = 12;
const LIST_GAP = 4;
const EDGE_MARGIN = 6;
const LIST_MAX_HEIGHT = 340;

/** 下拉里的各行：默认、候选，框里敲的（或存着的）一串不是哪个候选时最下面多一行「自定义」。 */
function entriesOf(props: SettingsFontPickerProps, shown: string, isDrafting: boolean): Entry[] {
  const { defaultChoice, choices, texts } = props;
  const entries: Entry[] = [
    { kind: 'default', value: '', ...defaultChoice },
    ...choices.map((choice): Entry => ({ kind: 'choice', ...choice })),
  ];
  const typed = cleanFontName(shown);
  const isCustom = typed !== '' && !entries.some((entry) => entry.value === typed);
  if (isCustom) {
    const hint = isDrafting ? texts.customTyped : texts.customSaved;
    entries.push({ kind: 'custom', value: typed, label: typed, hint });
  }
  return entries;
}

/** 这一行用什么字体画：候选用它自己的、后面接通用字族；默认那行和手敲的那串照存进配置后的样子接默认栈。 */
function familyOf(entry: Entry, props: SettingsFontPickerProps): string {
  if (entry.kind === 'choice') {
    return fontStackOf(entry.value, props.genericFamily);
  }
  return fontStackOf(entry.value, props.defaultStack);
}

function indexOfValue(entries: readonly Entry[], value: string): number {
  return Math.max(
    0,
    entries.findIndex((entry) => entry.value === cleanFontName(value)),
  );
}

interface ListPlace {
  readonly top: number;
  readonly left: number;
  readonly minWidth: number;
}

/** 弹层摆在框下面、右边跟框对齐；下面放不下、上面更宽敞时往上开；都不超出窗口。 */
function placeOf(field: HTMLElement, list: HTMLElement): ListPlace {
  const box = field.getBoundingClientRect();
  const height = list.offsetHeight;
  const roomBelow = window.innerHeight - box.bottom - LIST_GAP - EDGE_MARGIN;
  const isBelow = roomBelow >= height || roomBelow >= box.top;
  const top = isBelow ? box.bottom + LIST_GAP : box.top - LIST_GAP - height;
  const maxLeft = window.innerWidth - list.offsetWidth - EDGE_MARGIN;
  return {
    top: Math.max(EDGE_MARGIN, top),
    left: Math.max(EDGE_MARGIN, Math.min(box.right - list.offsetWidth, maxLeft)),
    minWidth: box.width,
  };
}

// 量好位置之前先藏着：第一帧还在左上角
const UNPLACED: CSSProperties = { visibility: 'hidden', maxHeight: LIST_MAX_HEIGHT };

function listStyleOf(place: ListPlace | null): CSSProperties {
  return place === null ? UNPLACED : { ...place, maxHeight: LIST_MAX_HEIGHT };
}

// 只滚弹层自己
function keepInView(list: HTMLElement, option: HTMLElement | null): void {
  if (option === null) {
    return;
  }
  const top = option.offsetTop;
  const bottom = top + option.offsetHeight;
  if (top < list.scrollTop) {
    list.scrollTop = top;
  } else if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom - list.clientHeight;
  }
}

/** 窗口变了大小、框外面的哪一层滚了，弹层就跟框对不上了：收起来。弹层里面、框里的字横着滚都不算。 */
function useDismissOnMove(fieldRef: RefObject<HTMLElement | null>, onDismiss: () => void): void {
  useEffect(() => {
    const handleScroll = (event: Event): void => {
      const field = fieldRef.current;
      const isAroundField =
        event.target instanceof Document ||
        (event.target instanceof Element && field !== null && event.target.contains(field));
      if (isAroundField) {
        onDismiss();
      }
    };
    window.addEventListener('resize', onDismiss);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [fieldRef, onDismiss]);
}

/** 弹层放进顶层、摆到框旁边；多出「自定义」那一行这类高度变了，往上开的要重摆。量好之前是 `null`。 */
function usePlacedList(
  listRef: RefObject<HTMLElement | null>,
  fieldRef: RefObject<HTMLElement | null>,
): ListPlace | null {
  const [place, setPlace] = useState<ListPlace | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const field = fieldRef.current;
    if (list === null || field === null) {
      return undefined;
    }
    // 先放进顶层再量：没打开的 popover 不占地方
    if (!list.matches(POPOVER_OPEN)) {
      list.showPopover();
    }
    const replace = (): void => setPlace(placeOf(field, list));
    replace();
    const observer = new ResizeObserver(replace);
    observer.observe(list);
    return () => observer.disconnect();
  }, [listRef, fieldRef]);
  return place;
}

/** 键盘走到的那一行要露出来。 */
function useHotInView(listRef: RefObject<HTMLElement | null>, hotId: string): void {
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null) {
      keepInView(list, list.querySelector<HTMLElement>(`#${CSS.escape(hotId)}`));
    }
  }, [listRef, hotId]);
}

function keyOf(entry: Entry): string {
  return `${entry.kind}:${entry.value}`;
}

function optionIdOf(listId: string, index: number): string {
  return `${listId}-${String(index)}`;
}

function FontOption(props: {
  readonly id: string;
  readonly entry: Entry;
  readonly family: string;
  readonly isHot: boolean;
  readonly isSaved: boolean;
  readonly onHover: () => void;
  readonly onPick: () => void;
}): ReactNode {
  const { entry } = props;
  return (
    <div
      id={props.id}
      role={OPTION_ROLE}
      aria-selected={props.isSaved}
      className={menuStyles.item}
      data-hot={props.isHot}
      onPointerMove={props.onHover}
      onClick={props.onPick}
    >
      <span className={menuStyles.check} aria-hidden>
        {props.isSaved ? CHECK_MARK : null}
      </span>
      <span className={menuStyles.label} style={{ fontFamily: props.family }}>
        {entry.label}
      </span>
      <span className={menuStyles.hint}>{entry.hint}</span>
    </div>
  );
}

function FontList(props: {
  readonly id: string;
  readonly label: string;
  readonly fieldRef: RefObject<HTMLDivElement | null>;
  readonly picker: SettingsFontPickerProps;
  readonly entries: readonly Entry[];
  readonly hot: number;
  readonly onHot: (index: number) => void;
  readonly onPick: (index: number) => void;
  readonly onDismiss: () => void;
}): ReactNode {
  const { id, entries, hot, picker } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const place = usePlacedList(listRef, props.fieldRef);
  useDismissOnMove(props.fieldRef, props.onDismiss);
  useHotInView(listRef, optionIdOf(id, hot));
  const renderOption = (entry: Entry, index: number): ReactNode => (
    <FontOption
      key={keyOf(entry)}
      id={optionIdOf(id, index)}
      entry={entry}
      family={familyOf(entry, picker)}
      isHot={index === hot}
      isSaved={entry.value === picker.value}
      onHover={() => props.onHot(index)}
      onPick={() => props.onPick(index)}
    />
  );
  const customEntry = entries.find((entry) => entry.kind === 'custom');
  return (
    <div
      ref={listRef}
      id={id}
      role={LISTBOX_ROLE}
      aria-label={props.label}
      popover={MANUAL_POPOVER}
      className={menuStyles.menu}
      style={listStyleOf(place)}
      // 按在弹层上不让框丢焦点：丢了就当离开，手敲的会被存掉
      onMouseDown={(event) => event.preventDefault()}
    >
      {entries.map((entry, index) => (entry === customEntry ? null : renderOption(entry, index)))}
      {customEntry === undefined ? null : (
        <div role={GROUP_ROLE} aria-label={picker.texts.custom}>
          <div role={SEPARATOR_ROLE} className={menuStyles.separator} />
          <div className={styles.groupHead} aria-hidden>
            {picker.texts.custom}
          </div>
          {renderOption(customEntry, entries.length - 1)}
        </div>
      )}
    </div>
  );
}

type KeyAction = 'next' | 'previous' | 'pick' | 'escape' | 'leave';

const KEY_ACTIONS: Readonly<Record<string, KeyAction>> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  Enter: 'pick',
  Escape: 'escape',
  Tab: 'leave',
};

/** 框里敲的一串（还没存）和弹层开没开、高亮哪一行；存进去、收起来都在这里。 */
function usePickerSession(props: SettingsFontPickerProps) {
  const { value, onChange } = props;
  const [draft, setDraft] = useState<string | null>(null);
  // 弹层开着时是高亮的那一行，收着是 null
  const [hot, setHot] = useState<number | null>(null);
  const shown = draft ?? value;
  const entries = entriesOf(props, shown, draft !== null);
  const close = useCallback(() => setHot(null), []);
  const save = (next: string): void => {
    setDraft(null);
    if (next !== value) {
      onChange(next);
    }
  };
  return {
    draft,
    hot,
    shown,
    entries,
    close,
    open: () => setHot(indexOfValue(entries, shown)),
    setHot,
    pick: (index: number) => {
      setHot(null);
      save(entries[index]?.value ?? value);
    },
    commitDraft: () => (draft === null ? undefined : save(cleanFontName(draft))),
    revert: () => setDraft(null),
    type: (next: string) => {
      const typedEntries = entriesOf(props, next, true);
      const match = typedEntries.findIndex((entry) => entry.value === cleanFontName(next));
      setDraft(next);
      // 敲的跟哪一项都对不上时高亮最下面「自定义」那一行，回车就用这一串
      setHot(match >= 0 ? match : typedEntries.length - 1);
    },
  };
}

type PickerSession = ReturnType<typeof usePickerSession>;

/** 框里的按键：↓ 展开，↑↓ 换高亮，回车选高亮的（收着时存敲的），Esc 先收起再撤回，Tab 收起。处理了才拦下。 */
function keyHandlerOf(session: PickerSession): (event: KeyboardEvent<HTMLInputElement>) => void {
  const { hot, entries } = session;
  const step = (delta: number): boolean => {
    if (hot === null) {
      session.open();
    } else {
      session.setHot((hot + delta + entries.length) % entries.length);
    }
    return true;
  };
  const runs: Readonly<Record<KeyAction, () => boolean>> = {
    next: () => step(1),
    previous: () => step(-1),
    pick: () => {
      if (hot === null) {
        session.commitDraft();
      } else {
        session.pick(hot);
      }
      return true;
    },
    escape: () => {
      if (hot !== null) {
        session.close();
        return true;
      }
      session.revert();
      return session.draft !== null;
    },
    leave: () => {
      session.close();
      return false;
    },
  };
  return (event) => {
    const action = KEY_ACTIONS[event.key];
    const hasModifier = event.metaKey || event.ctrlKey || event.altKey;
    if (action !== undefined && !hasModifier && runs[action]()) {
      event.preventDefault();
    }
  };
}

/** 框右边的小三角：点了展开、收起；不拿焦点，焦点一直在框里。 */
function ToggleButton(props: { readonly label: string; readonly onToggle: () => void }): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      tabIndex={-1}
      className={styles.toggle}
      aria-label={props.label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onToggle}
    >
      <Icon name={TOGGLE_ICON} size={TOGGLE_ICON_SIZE} />
    </button>
  );
}

/**
 * 字体下拉框（需求 0104），放在一行设置的右边：点框或按 ↓ 展开，候选各用自己的字体画；也能直接敲一串字体名（几个用逗号隔开），
 * 框里的字和最下面「自定义」那一行就用这串字体画，回车或离开才存，Esc 先收起、再按撤回。
 */
export function SettingsFontPicker(props: SettingsFontPickerProps): ReactNode {
  const listId = useId();
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const session = usePickerSession(props);
  const { draft, hot, shown, entries } = session;
  const isOpen = hot !== null;
  const isDrafting = draft !== null && cleanFontName(draft) !== props.value;
  return (
    <div ref={fieldRef} className={styles.field} data-open={isOpen} data-drafting={isDrafting}>
      <input
        ref={inputRef}
        className={styles.input}
        role={COMBOBOX_ROLE}
        aria-label={props.label}
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-autocomplete={NO_AUTOCOMPLETE}
        aria-activedescendant={hot === null ? undefined : optionIdOf(listId, hot)}
        autoComplete={AUTOCOMPLETE_OFF}
        spellCheck={false}
        placeholder={props.placeholder}
        value={shown}
        style={{ fontFamily: fontStackOf(shown, props.defaultStack) }}
        onMouseDown={() => (isOpen ? undefined : session.open())}
        onChange={(event) => session.type(event.currentTarget.value)}
        onKeyDown={keyHandlerOf(session)}
        onBlur={() => {
          session.close();
          session.commitDraft();
        }}
      />
      <ToggleButton
        label={props.texts.expand}
        onToggle={() => {
          inputRef.current?.focus({ preventScroll: true });
          if (isOpen) {
            session.close();
          } else {
            session.open();
          }
        }}
      />
      {hot === null ? null : (
        <FontList
          id={listId}
          label={props.label}
          fieldRef={fieldRef}
          picker={props}
          entries={entries}
          hot={hot}
          onHot={session.setHot}
          onPick={session.pick}
          onDismiss={session.close}
        />
      )}
    </div>
  );
}
