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
  Button,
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

// 在键帽上原地改（需求 0292，设置稿第 4.3 节）：点一个键帽，那里变成蓝框等用户按；行下面只多一句话

/** 「快捷键」一页的模型。 */
export type ShortcutsHandle = ModelHandleOf<ReturnType<typeof shortcutsModelOf>>;

type TakenAttempt = Extract<KeyAttempt, { kind: 'taken' }>;
type RefusedAttempt = Extract<KeyAttempt, { kind: 'refused' }>;

const PLAIN_BUTTON = 'button';
const GROUP_ROLE = 'group';
const ALERT_ROLE = 'alert';
const POLITE = 'polite';
const PRIMARY = 'primary';
const ESCAPE = 'Escape';
const BACKSPACE = 'Backspace';
const ADD_ICON = 'plus';
const TAKEN_ICON = 'alert';
const REFUSED_ICON = 'x';
const LINE_ICON_SIZE = 13;
const ADD_ICON_SIZE = 12;
const RECORDING_CELL_KEY = 'recording';
const TAKEN_CELL_KEY = 'taken';
// 点在这些地方不算「点别处」：正在改的那一格、这一行下面的那句话和按钮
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
 * 正在录的那一格：蓝框「按下新的组合键」。按下的键交给模型（换上、不让用、有人用着由它定）；Esc 不改了，⌫ 去掉这个键
 * （在最后加新键时没有要去掉的，也是不改了）。
 */
function Recorder(props: {
  readonly model: ShortcutsHandle;
  readonly slot: number | null;
}): ReactNode {
  const { model, slot } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  const { held, hold } = useHeldModifiers(platform);
  const boxRef = useRef<HTMLSpanElement>(null);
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
  useEffect(() => boxRef.current?.focus({ preventScroll: true }), []);
  return (
    <span
      ref={boxRef}
      tabIndex={-1}
      className={styles.recorder}
      aria-live={POLITE}
      data-shortcut-editing
    >
      {held.length === 0 ? text.pressNewKey : <KeyCaps caps={held} />}
    </span>
  );
}

/** 一行里的一格：照着的键（按钮）、正在录的蓝框、撞了描黄的新键。 */
type KeyCell =
  | { readonly kind: 'key'; readonly key: string; readonly slot: number }
  | { readonly kind: 'recording'; readonly slot: number | null }
  | { readonly kind: 'taken'; readonly key: string };

/** 正在改的那一格：在问用户（有人用着）时是描黄的新键，别的时候是蓝框。 */
function editingCellOf(editing: ShortcutEditState): KeyCell {
  const { attempt, slot } = editing;
  if (attempt.kind === 'taken') {
    return { kind: 'taken', key: attempt.key };
  }
  return { kind: 'recording', slot };
}

/** 一行的几格：现在的键，正在换的那一格换成正在改的样子，在最后加的接在后面。 */
function keyCellsOf(
  keys: readonly string[],
  editing: ShortcutEditState | null,
): readonly KeyCell[] {
  if (editing === null) {
    return keys.map((key, slot) => ({ kind: 'key', key, slot }));
  }
  const editingCell = editingCellOf(editing);
  const cells = keys.map((key, slot): KeyCell =>
    slot === editing.slot ? editingCell : { kind: 'key', key, slot },
  );
  return editing.slot === null ? [...cells, editingCell] : cells;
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
}): ReactNode {
  const { cell } = props;
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  if (cell.kind === 'recording') {
    return <Recorder model={props.model} slot={cell.slot} />;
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
  const cells = keyCellsOf(keysOf(shortcut, keyboard), editing);
  const edit = (slot?: number): void => {
    void model.dispatch('edit', { id: shortcut.id, slot });
  };
  const setKeyLabel = formatMessage(text.setKeyFor, { title });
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
      {cells.length === 0 ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.unusedButton}
          aria-label={setKeyLabel}
          title={setKeyLabel}
          onClick={() => edit()}
        >
          {text.unused}
        </button>
      ) : null}
      {cells.length > 0 && editing === null ? (
        <IconButton
          icon={ADD_ICON}
          iconSize={ADD_ICON_SIZE}
          label={formatMessage(text.addKeyTo, { title })}
          className={styles.addKey}
          onClick={() => edit()}
        />
      ) : null}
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

/** 撞了：一句谁在用、三个按钮，再一句拿过来以后那一条怎么样。 */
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
  return (
    <div className={styles.lines} data-shortcut-editing>
      <div role={ALERT_ROLE} className={joinClassNames(styles.line, styles.lineTaken)}>
        <Icon name={TAKEN_ICON} size={LINE_ICON_SIZE} />
        <span className={styles.lineText}>
          {formatMessage(text.keyTaken, { key, title: holder })}
        </span>
        <Button onClick={cancel}>{text.cancelKey}</Button>
        <Button onClick={() => void model.dispatch('listen', {})}>{text.pickAnotherKey}</Button>
        <Button variant={PRIMARY} onClick={() => void model.dispatch('takeOver', {})}>
          {text.takeOver}
        </Button>
      </div>
      <p className={styles.lineNote}>{formatMessage(effect, { key, title: holder })}</p>
    </div>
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
    <div role={ALERT_ROLE} className={joinClassNames(styles.line, styles.lineRefused)}>
      <Icon name={REFUSED_ICON} size={LINE_ICON_SIZE} />
      <span className={styles.lineText}>{sentence}</span>
    </div>
  );
}

/** 跟别处撞上的键，一句一条：在哪里按归谁。 */
function OverlapLines(props: { readonly editing: ShortcutEditState }): ReactNode {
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
  return props.editing.overlaps.map(({ kind, key, place, other }) => {
    const line = formatMessage(sentences[kind], {
      key: formatShortcut(key, platform),
      place: display(place),
      title: display(other),
    });
    return (
      <p key={line} className={styles.lineNote}>
        {line}
      </p>
    );
  });
}

/** 正在改的那一条下面只多一句话：录键时的提示、不让用的原因、撞了谁和怎么选。 */
export function ShortcutEditLine(props: {
  readonly model: ShortcutsHandle;
  readonly editing: ShortcutEditState;
}): ReactNode {
  const { model, editing } = props;
  const text = useText(messages);
  const { attempt } = editing;
  if (attempt.kind === 'taken') {
    return <TakenLine model={model} attempt={attempt} />;
  }
  const hint = editing.slot === null ? text.hintAddKey : text.hintReplaceKey;
  return (
    <div className={styles.lines} data-shortcut-editing>
      {attempt.kind === 'refused' ? <RefusedLine attempt={attempt} /> : null}
      <p className={styles.lineHint}>{hint}</p>
      <OverlapLines editing={editing} />
    </div>
  );
}
