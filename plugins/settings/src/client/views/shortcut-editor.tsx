import {
  formatMessage,
  formatShortcut,
  heldModifierCapsOf,
  shortcutCapsOf,
  shortcutOf,
  type CatalogedShortcut,
  type KeyboardPlatform,
  type KeyPress,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  Icon,
  IconButton,
  joinClassNames,
  KeyCap,
  useDisplayText,
  useKeyboardSettings,
  useShortcutRecorder,
  useText,
} from '@openatelier/ui';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { messages } from '../messages.ts';
import type { KeyAttempt, ShortcutEditState } from '../models/shortcut-edit.ts';
import { keysOf } from '../models/shortcut-rules.ts';
import type { shortcutsModelOf } from '../models/shortcuts.ts';
import styles from './shortcut-views.module.css';

// 在键帽上原地改（需求 0292，设置稿第 4.3 节）：点一个键帽，那里变成一样大的蓝框等用户按；名字下面一行小字说怎么按、为什么
// 不让用、撞了谁（0304：不再插在行下面把行撑高）

/** 「快捷键」一页的模型。 */
export type ShortcutsHandle = ModelHandleOf<ReturnType<typeof shortcutsModelOf>>;

type TakenAttempt = Extract<KeyAttempt, { kind: 'taken' }>;
type RefusedAttempt = Extract<KeyAttempt, { kind: 'refused' }>;

const PLAIN_BUTTON = 'button';
const GROUP_ROLE = 'group';
const ALERT_ROLE = 'alert';
const POLITE = 'polite';
const ESCAPE = 'Escape';
const BACKSPACE = 'Backspace';
const ADD_ICON = 'plus';
const TAKEN_ICON = 'alert';
const REFUSED_ICON = 'x';
const LINE_ICON_SIZE = 12;
const ADD_ICON_SIZE = 12;
const RECORDING_CELL_KEY = 'recording';
// 加一个键时蓝框里先画的：比一格键帽窄，蓝框正好放进「＋」「不用」原来那一格
const NEW_KEY_PLACEHOLDER = '…';
const TAKEN_CELL_KEY = 'taken';
// 点在这些地方不算「点别处」：正在改的那一格、名字下面那一行和它的按钮
const EDITING_SELECTOR = '[data-shortcut-editing]';

/** 一个键的一格格键帽：⇧ ⌘ D 分开画；一个键里不会有两格一样的字。 */
export function KeyCaps(props: { readonly caps: readonly string[] }): ReactNode {
  return (
    <span className={styles.caps}>
      {props.caps.map((cap) => (
        <KeyCap key={cap}>{cap}</KeyCap>
      ))}
    </span>
  );
}

/** 等用户按键的时候：点别处、切到别的窗口就是不改了。 */
function useCloseWhenLeaving(close: () => void): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null || target.closest(EDITING_SELECTOR) === null) {
        close();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('blur', close);
    };
  }, [close]);
}

/** 按着修饰键、还没按主键时先显示按着的（设置稿第 4.3 节）；松开了跟着少。 */
function useHeldModifiers(platform: KeyboardPlatform): {
  readonly held: readonly string[];
  readonly hold: (press: KeyPress) => void;
} {
  const [held, setHeld] = useState<readonly string[]>([]);
  const hold = useCallback(
    (press: KeyPress) => setHeld(heldModifierCapsOf(press, platform)),
    [platform],
  );
  useEffect(() => {
    window.addEventListener('keyup', hold, true);
    return () => window.removeEventListener('keyup', hold, true);
  }, [hold]);
  return { held, hold };
}

/**
 * 蓝框的宽高定死成它换下的那一格：换键时是原来的键帽（框里画着它，刚出来时量自己），加键时是「＋」「不用」那一格
 * （`slotWidth`，点的时候量的）；高跟刚出来时一样。按住修饰键多了少了框都不变，从点下到录完这一行一个像素都不动。
 */
function useFixedSize(slotWidth: number): RefObject<HTMLSpanElement | null> {
  const boxRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box !== null) {
      const { width, height } = box.getBoundingClientRect();
      box.style.width = `${Math.max(slotWidth, width)}px`;
      box.style.height = `${height}px`;
    }
  }, [slotWidth]);
  return boxRef;
}

/**
 * 正在录的那一格：跟键帽一样大的蓝框，先淡淡地画原来的键（加键时画「…」），按着修饰键时换成按着的一串小字；读屏念「按下新的组合键」。
 * 按下的键交给模型（换上、不让用、有人用着由它定）；Esc 不改了，⌫ 去掉这个键（在最后加新键时没有要去掉的，也是不改了）。
 */
function Recorder(props: {
  readonly model: ShortcutsHandle;
  readonly slot: number | null;
  readonly placeholder: ReactNode;
  readonly slotWidth: number;
}): ReactNode {
  const { model, slot } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  const { held, hold } = useHeldModifiers(platform);
  const boxRef = useFixedSize(props.slotWidth);
  const close = useCallback(() => void model.dispatch('closeEdit', {}), [model]);
  const handlePress = useCallback(
    (press: KeyPress) => {
      hold(press);
      const key = shortcutOf(press);
      if (key === undefined) {
        return;
      }
      if (key === ESCAPE) {
        close();
      } else if (key === BACKSPACE) {
        void model.dispatch(slot === null ? 'closeEdit' : 'removeKey', {});
      } else {
        void model.dispatch('tryKey', { key });
      }
    },
    [model, slot, hold, close],
  );
  useShortcutRecorder(handlePress);
  useCloseWhenLeaving(close);
  // 焦点跟到蓝框上：原来的键帽按钮换成了它，焦点不能丢到页面上
  useEffect(() => boxRef.current?.focus({ preventScroll: true }), [boxRef]);
  return (
    <span
      ref={boxRef}
      tabIndex={-1}
      className={styles.recorder}
      aria-live={POLITE}
      data-shortcut-editing
    >
      <span className={styles.readerOnly}>{text.pressNewKey}</span>
      {held.length === 0 ? (
        <span className={styles.recorderPlaceholder} aria-hidden>
          {props.placeholder}
        </span>
      ) : (
        // 按着的修饰键写成一串小字、放在定死宽的框里，多了省略，不把框撑开
        <span className={styles.recorderHeld}>{held.join('')}</span>
      )}
    </span>
  );
}

/** 一行里的一格：照着的键（按钮）、正在录的蓝框、撞了描黄的新键。 */
type KeyCell =
  | { readonly kind: 'key'; readonly key: string; readonly slot: number }
  | { readonly kind: 'recording'; readonly slot: number | null; readonly key: string | null }
  | { readonly kind: 'taken'; readonly key: string };

/** 正在改的那一格：在问用户（有人用着）时是描黄的新键，别的时候是蓝框（换的是哪个键记上，框里淡淡地画它）。 */
function editingCellOf(editing: ShortcutEditState, keys: readonly string[]): KeyCell {
  const { attempt, slot } = editing;
  if (attempt.kind === 'taken') {
    return { kind: 'taken', key: attempt.key };
  }
  return { kind: 'recording', slot, key: slot === null ? null : (keys[slot] ?? null) };
}

/** 一行的几格：现在的键，正在换的那一格换成正在改的样子；在最后加的不在这里，占的是「＋」那一格（{@link ShortcutKeys}）。 */
function keyCellsOf(
  keys: readonly string[],
  editing: ShortcutEditState | null,
): readonly KeyCell[] {
  if (editing === null) {
    return keys.map((key, slot) => ({ kind: 'key', key, slot }));
  }
  const editingCell = editingCellOf(editing, keys);
  return keys.map((key, slot): KeyCell =>
    slot === editing.slot ? editingCell : { kind: 'key', key, slot },
  );
}

// 一条的键不会重：照着的键按键认，正在改的那一格只有一个
function cellKeyOf(cell: KeyCell): string {
  if (cell.kind === 'key') {
    return cell.key;
  }
  return cell.kind === 'recording' ? RECORDING_CELL_KEY : TAKEN_CELL_KEY;
}

/** 改完、收起以后焦点回到这一行的键帽上，不丢到页面上。 */
function useFocusBackAfterEdit(isEditing: boolean): RefObject<HTMLSpanElement | null> {
  const keysRef = useRef<HTMLSpanElement>(null);
  const wasEditing = useRef(isEditing);
  useEffect(() => {
    const focused = document.activeElement;
    const isFocusLost = focused === null || focused === document.body;
    if (wasEditing.current && !isEditing && isFocusLost) {
      keysRef.current?.querySelector('button')?.focus({ preventScroll: true });
    }
    wasEditing.current = isEditing;
  }, [isEditing]);
  return keysRef;
}

/** 一格：照着的键是按钮（点了改它），正在录是蓝框，撞了是描黄的新键。 */
function KeyCellView(props: {
  readonly model: ShortcutsHandle;
  readonly cell: KeyCell;
  readonly title: string;
  readonly onEdit: (slot: number) => void;
  /** 加键时蓝框占的那一格（「＋」或「不用」）多宽；换键时是 0，框按原来的键帽量。 */
  readonly slotWidth?: number;
}): ReactNode {
  const { cell } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  if (cell.kind === 'recording') {
    const placeholder =
      cell.key === null ? (
        NEW_KEY_PLACEHOLDER
      ) : (
        <KeyCaps caps={shortcutCapsOf(cell.key, platform)} />
      );
    return (
      <Recorder
        model={props.model}
        slot={cell.slot}
        placeholder={placeholder}
        slotWidth={props.slotWidth ?? 0}
      />
    );
  }
  const caps = <KeyCaps caps={shortcutCapsOf(cell.key, platform)} />;
  if (cell.kind === 'taken') {
    return (
      <span className={joinClassNames(styles.keyButton, styles.keyTaken)} data-shortcut-editing>
        {caps}
      </span>
    );
  }
  const label = formatMessage(text.editKey, {
    title: props.title,
    key: formatShortcut(cell.key, platform),
  });
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.keyButton}
      aria-label={label}
      title={label}
      onClick={() => props.onEdit(cell.slot)}
    >
      {caps}
    </button>
  );
}

/** 没键时写的「不用」：点了设一个。 */
function UnusedButton(props: { readonly title: string; readonly onClick: () => void }): ReactNode {
  const text = useText(messages);
  const label = formatMessage(text.setKeyFor, { title: props.title });
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.unusedButton}
      aria-label={label}
      title={label}
      onClick={props.onClick}
    >
      {text.unused}
    </button>
  );
}

/** 最后的「＋」再加一个键；`isHeld`（这一条正在换键）时藏起来但还占着地方，读屏和 Tab 都跳过。 */
function AddKeyButton(props: {
  readonly title: string;
  readonly isHeld: boolean;
  readonly onClick: () => void;
}): ReactNode {
  const text = useText(messages);
  const { isHeld } = props;
  return (
    <IconButton
      icon={ADD_ICON}
      iconSize={ADD_ICON_SIZE}
      label={formatMessage(text.addKeyTo, { title: props.title })}
      className={joinClassNames(styles.addKey, isHeld && styles.addKeyHeld)}
      aria-hidden={isHeld}
      tabIndex={isHeld ? -1 : undefined}
      onClick={props.onClick}
    />
  );
}

/**
 * 一条的键帽（设置稿第 4.3 节）：每个键一个、点着改，几个之间写「或」，没键写「不用」（点了设一个）；悬停这一行在最后出
 * 「＋」再加一个。`editing` 是正在改的这一条，不是这一条给 `null`。
 */
export function ShortcutKeys(props: {
  readonly model: ShortcutsHandle;
  readonly shortcut: CatalogedShortcut;
  readonly editing: ShortcutEditState | null;
}): ReactNode {
  const { model, shortcut, editing } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const keysRef = useFocusBackAfterEdit(editing !== null);
  const title = display(shortcut.title);
  const keys = keysOf(shortcut, keyboard);
  const cells = keyCellsOf(keys, editing);
  const slotRef = useRef<HTMLSpanElement>(null);
  const [slotWidth, setSlotWidth] = useState(0);
  const edit = (slot?: number): void => {
    void model.dispatch('edit', { id: shortcut.id, slot });
  };
  // 加键：蓝框占「＋」（没键时「不用」）那一格，点的时候量下它多宽
  const add = (): void => {
    setSlotWidth(slotRef.current?.getBoundingClientRect().width ?? 0);
    edit();
  };
  const isAdding = editing?.slot === null;
  return (
    <span
      ref={keysRef}
      role={GROUP_ROLE}
      aria-label={formatMessage(text.keysOf, { title })}
      className={styles.keys}
    >
      {cells.map((cell, index) => (
        <Fragment key={cellKeyOf(cell)}>
          {index === 0 ? null : <span className={styles.or}>{text.or}</span>}
          <KeyCellView model={model} cell={cell} title={title} onEdit={edit} />
        </Fragment>
      ))}
      {/* 最后一格一直占着：平时是「＋」（没键时「不用」），加键时是蓝框，换键时「＋」藏起来但不让位，别的键不挪 */}
      <span ref={slotRef} className={styles.lastSlot}>
        {editing !== null && isAdding ? (
          <KeyCellView
            model={model}
            cell={editingCellOf(editing, keys)}
            title={title}
            onEdit={edit}
            slotWidth={slotWidth}
          />
        ) : null}
        {!isAdding && keys.length === 0 ? <UnusedButton title={title} onClick={add} /> : null}
        {!isAdding && keys.length > 0 ? (
          <AddKeyButton title={title} isHeld={editing !== null} onClick={add} />
        ) : null}
      </span>
    </span>
  );
}

/** 停下来问用户时：Esc 跟点「取消」一样。 */
function useEscapeToCancel(cancel: () => void): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === ESCAPE && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [cancel]);
}

/** 撞了：一句谁在用，后面三个文字按钮；拿过来以后那一条怎么样写在「拿过来」的悬停提示里。 */
function TakenLine(props: {
  readonly model: ShortcutsHandle;
  readonly attempt: TakenAttempt;
}): ReactNode {
  const { model, attempt } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  const cancel = useCallback(() => void model.dispatch('closeEdit', {}), [model]);
  useEscapeToCancel(cancel);
  const holder = display(attempt.holder.title);
  const key = formatShortcut(attempt.key, keyboard.platform);
  // 那一条只有这一个键时，拿过来以后它就没有快捷键了
  const isHolderLeftUnused = keysOf(attempt.holder, keyboard).length <= 1;
  const effect = isHolderLeftUnused ? text.takeOverEffectUnused : text.takeOverEffect;
  const sentence = formatMessage(text.keyTaken, { key, title: holder });
  return (
    <span
      role={ALERT_ROLE}
      className={joinClassNames(styles.editLine, styles.editTaken)}
      data-shortcut-editing
    >
      <Icon name={TAKEN_ICON} size={LINE_ICON_SIZE} />
      <span className={styles.editText} title={sentence}>
        {sentence}
      </span>
      <button type={PLAIN_BUTTON} className={styles.editAction} onClick={cancel}>
        {text.cancelKey}
      </button>
      <button
        type={PLAIN_BUTTON}
        className={styles.editAction}
        onClick={() => void model.dispatch('listen', {})}
      >
        {text.pickAnotherKey}
      </button>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.editAction, styles.editPrimary)}
        title={formatMessage(effect, { key, title: holder })}
        onClick={() => void model.dispatch('takeOver', {})}
      >
        {text.takeOver}
      </button>
    </span>
  );
}

/** 不让用：红字说为什么，蓝框不收。 */
function RefusedLine(props: { readonly attempt: RefusedAttempt }): ReactNode {
  const { attempt } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  const sentences = {
    'control-key': text.refusedControlKey,
    'full-screen': text.refusedFullScreen,
    'needs-modifier': text.refusedNeedsModifier,
    'text-editing': text.refusedTextEditing,
  };
  const sentence = formatMessage(sentences[attempt.reason], {
    key: formatShortcut(attempt.key, platform),
  });
  return (
    <span
      role={ALERT_ROLE}
      className={joinClassNames(styles.editLine, styles.editRefused)}
      data-shortcut-editing
    >
      <Icon name={REFUSED_ICON} size={LINE_ICON_SIZE} />
      <span className={styles.editText} title={sentence}>
        {sentence}
      </span>
    </span>
  );
}

/** 跟别处撞上的键，一句一条：在哪里按归谁。 */
function useOverlapSentences(editing: ShortcutEditState): readonly string[] {
  const text = useText(messages);
  const display = useDisplayText();
  const { platform } = useKeyboardSettings();
  const sentences = {
    'covers-shell': text.coversShell,
    'covered-inside': text.coveredInside,
    'blocks-inside': text.blocksInside,
    'blocked-by-full-screen': text.blockedByFullScreen,
    duplicate: text.duplicateKey,
  };
  return editing.overlaps.map(({ kind, key, place, other }) =>
    formatMessage(sentences[kind], {
      key: formatShortcut(key, platform),
      place: display(place),
      title: display(other),
    }),
  );
}

/**
 * 正在改的那一条名字下面的一行小字（0304）：录键时说怎么按，跟别处撞上的接在后面；不让用写红字原因；撞了写谁在用和三个选择。
 * 一行写完，放不下省略、悬停看全；这一行的高度跟没在改时一样。
 */
export function ShortcutEditLine(props: {
  readonly model: ShortcutsHandle;
  readonly editing: ShortcutEditState;
}): ReactNode {
  const { model, editing } = props;
  const text = useText(messages);
  const overlaps = useOverlapSentences(editing);
  const { attempt } = editing;
  if (attempt.kind === 'taken') {
    return <TakenLine model={model} attempt={attempt} />;
  }
  if (attempt.kind === 'refused') {
    return <RefusedLine attempt={attempt} />;
  }
  const hint = editing.slot === null ? text.hintAddKey : text.hintReplaceKey;
  const full = [hint, ...overlaps].join(text.lineJoin);
  return (
    <span className={styles.editLine} data-shortcut-editing>
      <span className={styles.editText} title={full}>
        <span>{hint}</span>
        {overlaps.map((sentence) => (
          <span key={sentence}>
            {text.lineJoin}
            {sentence}
          </span>
        ))}
      </span>
    </span>
  );
}
