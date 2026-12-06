import {
  shortcutOf,
  type CommandSpecs,
  type KeyboardSettings,
  type KeyPress,
  type ModelHandle,
  type ShortcutContribution,
  type ShortcutScope,
} from '@openatelier/sdk';
import { act, useCallback, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  isInShortcutPopup,
  ShortcutRoot,
  ShortcutScopeProvider,
  shortcutPopupProps,
  useShortcut,
  useShortcutLabel,
  useShortcutRecorder,
} from './shortcuts.tsx';

const SCOPE_KEY = 'tab-1';
const OWNER = 'openatelier.test/counter';
const MAC: KeyboardSettings = { platform: 'mac', overrides: {} };
const LABEL_TEST_ID = 'label';
const BUTTON_TEXT = '按钮';
const OUTSIDE_TEXT = '外面的按钮';
const BUTTON_TYPE = 'button';
const CONTENT_LAYER = 'content';
const RESET = 'reset';

/** 只记下调过哪些命令的模型：快捷键写了命令时调它。 */
function recordingModel(): ModelHandle & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    id: SCOPE_KEY,
    type: OWNER,
    calls,
    getState: () => ({}),
    subscribe: () => () => undefined,
    dispatch: (name: string) => {
      calls.push(name);
      return Promise.resolve(undefined);
    },
  };
}

const SHORTCUTS: readonly ShortcutContribution<CommandSpecs>[] = [
  { id: 'reset', title: '清零', keys: ['Mod+0'], command: 'reset', input: {} },
  { id: 'openMenu', title: '打开菜单', keys: ['Shift+F10'] },
];

function Label(props: { readonly id: string }): ReactNode {
  return <span data-testid={LABEL_TEST_ID}>{useShortcutLabel(props.id) ?? ''}</span>;
}

function MenuOpener(props: { readonly onOpen: () => void }): ReactNode {
  useShortcut('openMenu', props.onOpen);
  return <button type={BUTTON_TYPE}>{BUTTON_TEXT}</button>;
}

/** 点一下开始录，录到第一个键就停。 */
function Recorder(props: { readonly onRecord: (key: string) => void }): ReactNode {
  const [isRecording, setIsRecording] = useState(false);
  const { onRecord } = props;
  const handlePress = useCallback(
    (press: KeyPress) => {
      onRecord(shortcutOf(press) ?? '');
      setIsRecording(false);
    },
    [onRecord],
  );
  useShortcutRecorder(isRecording ? handlePress : undefined);
  return (
    <button type={BUTTON_TYPE} onClick={() => setIsRecording(true)}>
      {BUTTON_TEXT}
    </button>
  );
}

interface Setup {
  readonly keyboard?: KeyboardSettings;
  readonly outer?: readonly ShortcutScope[];
  readonly onRecordingChange?: (isRecording: boolean) => void;
  readonly children: ReactNode;
}

/** 画一个范围：焦点在它里面时，它的快捷键在 `outer` 之前算。 */
function render(model: ModelHandle, setup: Setup): void {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      <ShortcutRoot
        keyboard={setup.keyboard ?? MAC}
        onRecordingChange={setup.onRecordingChange}
        collectScopes={(target, scopeOf) => {
          const own = target?.closest('[data-scope]') === null ? undefined : scopeOf(SCOPE_KEY);
          return [...(own === undefined ? [] : [own]), ...(setup.outer ?? [])];
        }}
      >
        <div data-scope>
          <ShortcutScopeProvider
            scopeKey={SCOPE_KEY}
            owner={OWNER}
            layer={CONTENT_LAYER}
            shortcuts={SHORTCUTS}
            model={model}
            onError={() => undefined}
          >
            {setup.children}
          </ShortcutScopeProvider>
        </div>
        <button type={BUTTON_TYPE}>{OUTSIDE_TEXT}</button>
      </ShortcutRoot>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
}

function focusButton(name: string): void {
  const button = [...document.querySelectorAll('button')].find((each) => each.textContent === name);
  button?.focus();
}

describe('快捷键的范围（需求 0045）', () => {
  test('焦点在范围里时按下它声明的键：写了命令的调模型的命令，不再往外传', async () => {
    const model = recordingModel();
    const outerRan: string[] = [];
    const outer: ShortcutScope = {
      layer: 'global',
      isBlocking: false,
      bindings: [{ id: 'shell:x', keys: ['Meta+0'], run: () => outerRan.push('x') }],
    };
    render(model, { outer: [outer], children: <MenuOpener onOpen={() => undefined} /> });
    focusButton(BUTTON_TEXT);
    await userEvent.keyboard('{Meta>}0{/Meta}');
    expect(model.calls).toEqual(['reset']);
    expect(outerRan).toEqual([]);

    focusButton(OUTSIDE_TEXT);
    await userEvent.keyboard('{Meta>}0{/Meta}');
    expect(outerRan).toEqual(['x']);
  });

  test('没写命令的交给视图：视图用 useShortcut 接住；视图没挂着就当没声明', async () => {
    const model = recordingModel();
    const opened: string[] = [];
    render(model, { children: <MenuOpener onOpen={() => opened.push('menu')} /> });
    focusButton(BUTTON_TEXT);
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(opened).toEqual(['menu']);
  });

  test('按钮提示上的字：按系统写，覆盖表里改了就跟着变，「不用」了是空的', async () => {
    const model = recordingModel();
    render(model, { children: <Label id={RESET} /> });
    expect(document.querySelector(`[data-testid="${LABEL_TEST_ID}"]`)?.textContent).toBe('⌘0');
  });

  test('覆盖表里换了键：新键管用，旧键不管用了', async () => {
    const model = recordingModel();
    const keyboard: KeyboardSettings = {
      platform: 'mac',
      overrides: { [`${OWNER}:reset`]: ['Mod+9'] },
    };
    render(model, { keyboard, children: <Label id={RESET} /> });
    expect(document.querySelector(`[data-testid="${LABEL_TEST_ID}"]`)?.textContent).toBe('⌘9');
    const label = document.querySelector<HTMLElement>(`[data-testid="${LABEL_TEST_ID}"]`);
    label?.setAttribute('tabindex', '-1');
    label?.focus();
    await userEvent.keyboard('{Meta>}0{/Meta}');
    expect(model.calls).toEqual([]);
    await userEvent.keyboard('{Meta>}9{/Meta}');
    expect(model.calls).toEqual(['reset']);
  });

  test('标了弹层的元素认得出来', () => {
    const popup = document.body.appendChild(document.createElement('div'));
    Object.entries(shortcutPopupProps).forEach(([name, value]) =>
      popup.setAttribute(name, String(value)),
    );
    const inside = popup.appendChild(document.createElement('button'));
    expect(isInShortcutPopup(inside)).toBe(true);
    expect(isInShortcutPopup(document.body)).toBe(false);
    popup.remove();
  });
});

describe('录键（需求 0052）', () => {
  test('录的时候按键只交给录的一方，不触发快捷键、不往外传；录完照旧', async () => {
    const model = recordingModel();
    const recorded: string[] = [];
    const recordingChanges: boolean[] = [];
    const leaked: string[] = [];
    const handleLeak = (event: KeyboardEvent): void => {
      leaked.push(event.key);
    };
    window.addEventListener('keydown', handleLeak);
    onTestFinished(() => window.removeEventListener('keydown', handleLeak));
    render(model, {
      onRecordingChange: (isRecording) => recordingChanges.push(isRecording),
      children: <Recorder onRecord={(key) => recorded.push(key)} />,
    });
    const button = [...document.querySelectorAll('button')].find(
      (each) => each.textContent === BUTTON_TEXT,
    );
    button?.focus();
    act(() => button?.click());
    expect(recordingChanges).toEqual([true]);
    // 用 ↩ 点开的，↩ 还没松开
    const held = { key: 'Enter', code: 'Enter', repeat: true, bubbles: true, cancelable: true };
    act(() => {
      button?.dispatchEvent(new KeyboardEvent('keydown', held));
    });
    expect(recorded).toEqual([]);
    const reset = { key: '0', code: 'Digit0', metaKey: true, bubbles: true, cancelable: true };
    const press = new KeyboardEvent('keydown', reset);
    act(() => {
      button?.dispatchEvent(press);
    });
    expect(recorded).toEqual(['Meta+0']);
    expect(press.defaultPrevented).toBe(true);
    expect(recordingChanges).toEqual([true, false]);
    expect(model.calls).toEqual([]);
    expect(leaked).toEqual([]);
    await userEvent.keyboard('{Meta>}0{/Meta}');
    expect(model.calls).toEqual(['reset']);
  });
});
