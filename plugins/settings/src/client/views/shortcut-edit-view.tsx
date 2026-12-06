import {
  formatMessage,
  formatShortcut,
  shortcutOf,
  type KeyPress,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  Button,
  Icon,
  IconButton,
  SettingsNotice,
  SettingsPane,
  SettingsTitle,
  useDisplayText,
  useKeyboardSettings,
  useModelState,
  useShortcutRecorder,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { createShortcutEditModel, KeyAttempt } from '../models/shortcut-edit.ts';
import { keysOf, type KeyOverlap, type LocatedShortcut } from '../models/shortcut-rules.ts';
import { SaveFailureNotice } from './config-notices.tsx';
import styles from './settings-views.module.css';
import { useWhenActive } from './shortcut-views.tsx';

type EditHandle = ModelHandleOf<ReturnType<typeof createShortcutEditModel>>;

const PLAIN_BUTTON = 'button';
const PRIMARY = 'primary';
const ESCAPE = 'Escape';
const REMOVE_ICON = 'x';
const ADD_ICON = 'plus';
const SMALL_ICON = 13;
const KEY_SEPARATOR = '、';

/** 一个键按这个系统写给人看的字。 */
function useKeyLabel(): (key: string) => string {
  const { platform } = useKeyboardSettings();
  return (key) => formatShortcut(key, platform);
}

/** 等用户按键的时候：点别处、切到别的窗口就是不加了。 */
function useStopWhenLeaving(
  isListening: boolean,
  recorderRef: RefObject<HTMLElement | null>,
  stop: () => void,
): void {
  useEffect(() => {
    if (!isListening) {
      return undefined;
    }
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (recorderRef.current?.contains(target) !== true) {
        stop();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('blur', stop);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('blur', stop);
    };
  }, [isListening, recorderRef, stop]);
}

/** 有话要用户看（不能用、有人用着）时，Esc 先收掉它，不收这张卡。 */
function useEscapeToDismiss(isActive: boolean, dismiss: () => void): void {
  useEffect(() => {
    if (!isActive) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === ESCAPE && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        dismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isActive, dismiss]);
}

/** 现在的几个键，各能去掉；最后是「再加一个键」。 */
function KeyEditor(props: { readonly model: EditHandle }): ReactNode {
  const { model } = props;
  const { keys, attempt } = useModelState(model);
  const text = useText(messages);
  const keyLabel = useKeyLabel();
  const recorderRef = useRef<HTMLButtonElement>(null);
  const isListening = attempt.kind === 'listening';
  const stop = useCallback(() => void model.dispatch('stop', {}), [model]);
  const handlePress = useCallback(
    (press: KeyPress) => {
      const key = shortcutOf(press);
      if (key === ESCAPE) {
        stop();
      } else if (key !== undefined) {
        void model.dispatch('tryKey', { key });
      }
    },
    [model, stop],
  );
  useShortcutRecorder(isListening ? handlePress : undefined);
  useStopWhenLeaving(isListening, recorderRef, stop);
  const removeKey = (key: string): void => {
    void model.dispatch('removeKey', { key });
    // 点的那个按钮跟着没了，焦点留在这张卡里
    recorderRef.current?.focus({ preventScroll: true });
  };
  const addLabel = keys.length === 0 ? text.setKey : text.addKey;
  return (
    <div className={styles.keys}>
      {keys.map((key) => (
        <span key={key} className={styles.keyChip}>
          {keyLabel(key)}
          <IconButton
            icon={REMOVE_ICON}
            iconSize={SMALL_ICON}
            label={formatMessage(text.removeKey, { key: keyLabel(key) })}
            onClick={() => removeKey(key)}
          />
        </span>
      ))}
      <button
        ref={recorderRef}
        type={PLAIN_BUTTON}
        className={styles.recorder}
        aria-pressed={isListening}
        onClick={() => void model.dispatch(isListening ? 'stop' : 'listen', {})}
      >
        {isListening ? null : <Icon name={ADD_ICON} size={SMALL_ICON} />}
        {isListening ? text.pressKey : addLabel}
      </button>
    </div>
  );
}

/** 刚才按的键没直接加上：说为什么；同一处有人用的可以换过来。 */
function AttemptNotice(props: {
  readonly attempt: KeyAttempt;
  readonly model: EditHandle;
}): ReactNode {
  const { attempt, model } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const keyLabel = useKeyLabel();
  const dismiss = useCallback(() => void model.dispatch('stop', {}), [model]);
  useEscapeToDismiss(attempt.kind === 'refused' || attempt.kind === 'taken', dismiss);
  if (attempt.kind === 'refused') {
    const sentences = {
      'control-key': text.refusedControlKey,
      'full-screen': text.refusedFullScreen,
      'needs-modifier': text.refusedNeedsModifier,
      'text-editing': text.refusedTextEditing,
    };
    const sentence = formatMessage(sentences[attempt.reason], { key: keyLabel(attempt.key) });
    return <SettingsNotice text={sentence} />;
  }
  if (attempt.kind === 'taken') {
    const title = display(attempt.holder.title);
    return (
      <SettingsNotice text={formatMessage(text.keyTaken, { key: keyLabel(attempt.key), title })}>
        <Button variant={PRIMARY} onClick={() => void model.dispatch('takeOver', {})}>
          {text.takeOver}
        </Button>
        <Button onClick={dismiss}>{text.leaveIt}</Button>
      </SettingsNotice>
    );
  }
  return null;
}

/** 跟别处撞上的键，一句一条：在哪里按归谁。 */
function Overlaps(props: { readonly overlaps: readonly KeyOverlap[] }): ReactNode {
  const text = useText(messages);
  const display = useDisplayText();
  const keyLabel = useKeyLabel();
  const sentences: Readonly<Record<KeyOverlap['kind'], string>> = {
    'covers-shell': text.coversShell,
    'covered-inside': text.coveredInside,
    'blocks-inside': text.blocksInside,
    'blocked-by-full-screen': text.blockedByFullScreen,
    duplicate: text.duplicateKey,
  };
  const lines = props.overlaps.map(({ kind, key, place, other }) =>
    formatMessage(sentences[kind], {
      key: keyLabel(key),
      place: display(place),
      title: display(other),
    }),
  );
  return lines.map((line) => (
    <p key={line} className={styles.overlap}>
      {line}
    </p>
  ));
}

function ResetButton(props: {
  readonly located: LocatedShortcut;
  readonly onReset: () => void;
}): ReactNode {
  const { platform } = useKeyboardSettings();
  const text = useText(messages);
  const keyLabel = useKeyLabel();
  const defaults = keysOf(props.located.shortcut, { platform, overrides: {} });
  const keys = defaults.map((key) => keyLabel(key)).join(KEY_SEPARATOR);
  return (
    <div className={styles.reset}>
      <Button onClick={props.onReset}>{formatMessage(text.resetKeys, { keys })}</Button>
    </div>
  );
}

/** 改一条快捷键：加键、去掉键、恢复默认，跟别处撞上了写清楚归谁。 */
export function ShortcutEditView(props: ViewProps<EditHandle>): ReactNode {
  const { model } = props;
  const { located, isChanged, attempt, overlaps, failure } = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const whenActive = useWhenActive();
  if (located === null) {
    return (
      <SettingsPane>
        <SettingsTitle title={text.shortcuts} aside={text.shortcutGone} />
      </SettingsPane>
    );
  }
  const { group, shortcut } = located;
  return (
    <SettingsPane>
      <SettingsTitle title={display(shortcut.title)} />
      <p className={styles.where}>{whenActive(group)}</p>
      <KeyEditor model={model} />
      <AttemptNotice attempt={attempt} model={model} />
      <SaveFailureNotice failure={failure} />
      <Overlaps overlaps={overlaps} />
      {isChanged ? (
        <ResetButton located={located} onReset={() => void model.dispatch('reset', {})} />
      ) : null}
    </SettingsPane>
  );
}
