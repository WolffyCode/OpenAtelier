import {
  effectiveKeys,
  formatShortcut,
  resolveKeyPress,
  shortcutIdOf,
  type CommandSpecs,
  type KeyboardPlatform,
  type KeyboardSettings,
  type KeyPress,
  type ModelHandle,
  type ShortcutBinding,
  type ShortcutContribution,
  type ShortcutOverrides,
  type ShortcutScope,
} from '@openatelier/sdk';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

// 页面上的快捷键（需求 0045）：一个按键分发在 window 的捕获阶段拿到按键，向外壳要焦点所在的各层，
// 按 sdk 的 resolveKeyPress 找到接住的那一条。组件页签、插件弹层把自己的快捷键登记成一层，视图在里面接没写命令的那些

/** 登记了的一层：按键时才现算它的快捷键，覆盖表、视图接的键都是那一刻的。 */
interface ScopeEntry {
  scope(): ShortcutScope;
}

/** 正在录键时拿到每一次按键的函数。 */
type PressRecorder = (press: KeyPress) => void;

interface ShortcutRegistry {
  readonly keyboard: KeyboardSettings;
  register(scopeKey: string, entry: ScopeEntry): () => void;
  /** 开始录键；返回停下的函数。 */
  record(recorder: PressRecorder): () => void;
}

const RegistryContext = createContext<ShortcutRegistry | null>(null);

/** 视图在自己那一层里接快捷键、取显示的字。 */
interface ViewShortcuts {
  handle(localId: string, handler: () => void): () => void;
  label(localId: string): string | undefined;
}

const ViewShortcutsContext = createContext<ViewShortcuts | null>(null);

const POPUP_ATTRIBUTE = 'data-shortcut-popup';
const POPUP_SELECTOR = `[${POPUP_ATTRIBUTE}]`;
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/**
 * 摊在页签里组件自己画的弹层（菜单、下拉、确认条）的根元素上：焦点在它里面时它是最里层，外层的键不往下走。
 */
export const shortcutPopupProps = { [POPUP_ATTRIBUTE]: true } as const;

function isInside(target: Element | null, selector: string): boolean {
  return target !== null && target.closest(selector) !== null;
}

/** 焦点是不是在页签里标了弹层的元素里。 */
export function isInShortcutPopup(target: Element | null): boolean {
  return isInside(target, POPUP_SELECTOR);
}

/** 从焦点往外，各层由外壳排好：`scopeOf` 取页签、弹层登记的那一层。 */
export type CollectScopes = (
  target: Element | null,
  scopeOf: (scopeKey: string) => ShortcutScope | undefined,
) => readonly ShortcutScope[];

function claim(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

/** 向外壳要焦点所在的各层，找到接住这次按键的那一条。 */
function dispatchPress(
  event: KeyboardEvent,
  context: {
    readonly platform: KeyboardPlatform;
    readonly collectScopes: CollectScopes;
    readonly scopeOf: (scopeKey: string) => ShortcutScope | undefined;
  },
): void {
  const target = event.target instanceof Element ? event.target : null;
  const isEditing = isInside(target, EDITABLE_SELECTOR);
  const scopes = context.collectScopes(target, context.scopeOf);
  const resolution = resolveKeyPress(scopes, event, { platform: context.platform, isEditing });
  if (resolution.kind === 'pass') {
    return;
  }
  claim(event);
  if (resolution.kind === 'run') {
    resolution.binding.run();
  }
}

/**
 * 页面上的按键分发（需求 0045）：在 window 的捕获阶段拿到按键，接住了就不再往外传、也不交给浏览器；
 * 输入法正在组字、前面已经有人处理过（`defaultPrevented`，比如浏览器页面的全屏键）的不管。
 * 有人在录键（{@link useShortcutRecorder}）时按键都交给它；开始录、录完了调 `onRecordingChange`，
 * 在分发之前就截走按键的（全屏键）据此先放开。
 */
export function ShortcutRoot(props: {
  readonly keyboard: KeyboardSettings;
  readonly collectScopes: CollectScopes;
  readonly onRecordingChange?: ((isRecording: boolean) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { keyboard, collectScopes, onRecordingChange } = props;
  const [entries] = useState(() => new Map<string, ScopeEntry>());
  const recorderRef = useRef<PressRecorder | null>(null);
  useEffect(() => {
    const scopeOf = (scopeKey: string): ShortcutScope | undefined => entries.get(scopeKey)?.scope();
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.defaultPrevented) {
        return;
      }
      if (recorderRef.current === null) {
        dispatchPress(event, { platform: keyboard.platform, collectScopes, scopeOf });
        return;
      }
      claim(event);
      // 按住不放接着来的不算：用 ↩ 点的「再加一个键」，↩ 还没松开
      if (!event.repeat) {
        recorderRef.current(event);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [entries, keyboard, collectScopes]);
  const registry = useMemo<ShortcutRegistry>(
    () => ({
      keyboard,
      register: (scopeKey, entry) => {
        entries.set(scopeKey, entry);
        return () => {
          if (entries.get(scopeKey) === entry) {
            entries.delete(scopeKey);
          }
        };
      },
      record: (recorder) => {
        recorderRef.current = recorder;
        onRecordingChange?.(true);
        return () => {
          if (recorderRef.current === recorder) {
            recorderRef.current = null;
            onRecordingChange?.(false);
          }
        };
      },
    }),
    [entries, keyboard, onRecordingChange],
  );
  return <RegistryContext value={registry}>{props.children}</RegistryContext>;
}

function useRegistry(): ShortcutRegistry {
  const registry = useContext(RegistryContext);
  if (registry === null) {
    throw new Error('快捷键的范围只能在 ShortcutRoot 里面用');
  }
  return registry;
}

/** 按哪个系统认键、用户改过的键：外壳按它算自己的快捷键。 */
export function useKeyboardSettings(): KeyboardSettings {
  return useRegistry().keyboard;
}

/**
 * 录键（需求 0052）：给了 `onPress` 就是正在录，页面上每一次按键都交给它，不触发任何快捷键，也不往外传；
 * 给 `undefined` 是没在录。用 sdk 的 `shortcutOf` 把按键写成快捷键。
 */
export function useShortcutRecorder(onPress: ((press: KeyPress) => void) | undefined): void {
  const registry = useRegistry();
  useEffect(
    () => (onPress === undefined ? undefined : registry.record(onPress)),
    [registry, onPress],
  );
}

/** 一层的样子：谁的、在哪层、声明了哪些快捷键、调哪个模型的命令。 */
interface ScopeSpec<Specs extends CommandSpecs> {
  readonly owner: string;
  readonly layer: 'content' | 'popup';
  readonly shortcuts: readonly ShortcutContribution<Specs>[];
  readonly model: ModelHandle<unknown, Specs>;
  readonly onError: (message: string, error: unknown) => void;
}

/** 一条快捷键接住时做什么：写了命令就调模型，没写就找视图接的；视图没接时这一层就不算声明了它。 */
function runOf<Specs extends CommandSpecs>(
  shortcut: ShortcutContribution<Specs>,
  spec: ScopeSpec<Specs>,
  handlers: ReadonlyMap<string, () => void>,
): (() => void) | undefined {
  const { command, input } = shortcut;
  if (command === undefined || input === undefined) {
    return handlers.get(shortcut.id);
  }
  return () => {
    spec.model.dispatch(command, input).catch((error: unknown) => {
      spec.onError(`快捷键 ${shortcutIdOf(spec.owner, shortcut.id)} 的命令出错了`, error);
    });
  };
}

function scopeOfSpec<Specs extends CommandSpecs>(
  spec: ScopeSpec<Specs>,
  overrides: ShortcutOverrides,
  handlers: ReadonlyMap<string, () => void>,
): ShortcutScope {
  const bindings = spec.shortcuts.flatMap((shortcut): ShortcutBinding[] => {
    const run = runOf(shortcut, spec, handlers);
    const id = shortcutIdOf(spec.owner, shortcut.id);
    return run === undefined
      ? []
      : [{ id, keys: effectiveKeys(id, shortcut.keys, overrides), run }];
  });
  return { layer: spec.layer, isBlocking: spec.layer === 'popup', bindings };
}

function declaredShortcut<Specs extends CommandSpecs>(
  spec: ScopeSpec<Specs>,
  localId: string,
): ShortcutContribution<Specs> {
  const shortcut = spec.shortcuts.find((each) => each.id === localId);
  if (shortcut === undefined) {
    throw new Error(`${spec.owner} 没有声明快捷键 ${localId}`);
  }
  return shortcut;
}

/**
 * 一个组件页签或插件弹层的快捷键：登记成一层（外壳按 `scopeKey` 取），里面的视图用 {@link useShortcut} 接没写命令的那些、
 * 用 {@link useShortcutLabel} 取显示的字。
 */
export function ShortcutScopeProvider<Specs extends CommandSpecs>(
  props: ScopeSpec<Specs> & { readonly scopeKey: string; readonly children: ReactNode },
): ReactNode {
  const { scopeKey, owner, layer, shortcuts, model, onError } = props;
  const registry = useRegistry();
  const { keyboard } = registry;
  const [handlers] = useState(() => new Map<string, () => void>());
  useEffect(() => {
    const spec = { owner, layer, shortcuts, model, onError };
    return registry.register(scopeKey, {
      scope: () => scopeOfSpec(spec, keyboard.overrides, handlers),
    });
  }, [registry, keyboard, scopeKey, owner, layer, shortcuts, model, onError, handlers]);
  const view = useMemo<ViewShortcuts>(() => {
    const spec = { owner, layer, shortcuts, model, onError };
    return {
      handle: (localId, handler) => {
        if (declaredShortcut(spec, localId).command !== undefined) {
          throw new Error(`快捷键 ${localId} 写了命令，不用视图接`);
        }
        handlers.set(localId, handler);
        return () => {
          if (handlers.get(localId) === handler) {
            handlers.delete(localId);
          }
        };
      },
      label: (localId) => {
        const id = shortcutIdOf(owner, localId);
        const [first] = effectiveKeys(id, declaredShortcut(spec, localId).keys, keyboard.overrides);
        return first === undefined ? undefined : formatShortcut(first, keyboard.platform);
      },
    };
  }, [keyboard, owner, layer, shortcuts, model, onError, handlers]);
  return <ViewShortcutsContext value={view}>{props.children}</ViewShortcutsContext>;
}

const STANDALONE_SCOPE_KEY = 'standalone';
// 跟外壳一样：焦点在视图自己画的弹层里（菜单、确认框）时，那是更里面的一层，视图的快捷键不算
const INNER_POPUP: ShortcutScope = { layer: 'popup', isBlocking: true, bindings: [] };
const collectStandaloneScope: CollectScopes = (target, scopeOf) => {
  const scope = scopeOf(STANDALONE_SCOPE_KEY);
  if (scope === undefined) {
    return [];
  }
  return isInShortcutPopup(target) ? [INNER_POPUP, scope] : [scope];
};

/**
 * 单独画一个组件或弹层的视图时用（视图的组件测试、单独预览）：自带按键分发，焦点在页面哪儿都归这一层，
 * 没有外壳的焦点卡、全局那几层。
 */
export function StandaloneShortcutScope<Specs extends CommandSpecs>(
  props: ScopeSpec<Specs> & { readonly keyboard: KeyboardSettings; readonly children: ReactNode },
): ReactNode {
  const { keyboard, children, ...spec } = props;
  return (
    <ShortcutRoot keyboard={keyboard} collectScopes={collectStandaloneScope}>
      <ShortcutScopeProvider scopeKey={STANDALONE_SCOPE_KEY} {...spec}>
        {children}
      </ShortcutScopeProvider>
    </ShortcutRoot>
  );
}

function useViewShortcuts(): ViewShortcuts {
  const view = useContext(ViewShortcutsContext);
  if (view === null) {
    throw new Error('useShortcut、useShortcutLabel 只能在 ShortcutScopeProvider 里面用');
  }
  return view;
}

/**
 * 视图接一条没写命令的快捷键（`id` 是组件或弹层声明里的 id）：接着的时候这一层才算声明了它。
 * `handler` 给 `undefined` 是现在不接（比如列表换成了搜索结果），按键照旧往外层走。
 * @throws 这条快捷键没声明、或者写了命令时
 */
export function useShortcut(id: string, handler: (() => void) | undefined): void {
  const view = useViewShortcuts();
  useEffect(
    () => (handler === undefined ? undefined : view.handle(id, handler)),
    [view, id, handler],
  );
}

/**
 * 一条快捷键生效的第一个键、按当前系统写好的字（`⇧⌘.`），按钮提示、提示语里用；用户设成「不用」了是 `undefined`。
 * @throws 这条快捷键没声明时
 */
export function useShortcutLabel(id: string): string | undefined {
  return useViewShortcuts().label(id);
}

/**
 * 取快捷键显示用的字的函数，给要一次取好几条的地方用（比如拼菜单的每一项）；一条就用 {@link useShortcutLabel}。
 */
export function useShortcutLabeler(): (id: string) => string | undefined {
  const view = useViewShortcuts();
  return (id) => view.label(id);
}

/** 按钮提示上带着快捷键的字（「显示隐藏文件 ⇧⌘.」）；这条快捷键设成「不用」了就只有名字。 */
export function withShortcutLabel(label: string, shortcutLabel: string | undefined): string {
  return shortcutLabel === undefined ? label : `${label} ${shortcutLabel}`;
}
