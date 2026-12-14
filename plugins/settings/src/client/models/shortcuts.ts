import {
  defineModel,
  formatShortcut,
  keybindingsConfig,
  keyboardSettingsOf,
  revealCommandOf,
  z,
  type CatalogedShortcut,
  type ConfigProblem,
  type ConfigStore,
  type Context,
  type DisplayText,
  type KeyboardPlatform,
  type KeyboardSettings,
  type ShortcutCatalog,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { searchWordsOf, shortcutInQuery } from '../page/settings-search.ts';
import type { SettingsBadgeSource, SettingsSearchItem } from '../registry/settings-definitions.ts';
import { changedBadgeOf } from './changed-badge.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';
import type { SaveFailure } from './saving.ts';
import {
  KeyEditor,
  LISTENING,
  shownShortcutOf,
  startEditing,
  type EditOutcome,
  type ShortcutEditState,
} from './shortcut-edit.ts';
import { isChanged, isSettingsOnly, keysOf, type ShortcutContext } from './shortcut-rules.ts';

const KEY_SEPARATOR = ' ';
const LINE_BREAK = '\n';

/**
 * 这一页的过滤（需求 0292，只滤这一页、不跳走）：`words` 照名字或写成组合键的样子滤，空的是不滤；`key` 是「按键找」，
 * 按下的键还没来时 `key` 是 `null`，先都列着。
 */
export type ShortcutFilter =
  | { readonly kind: 'words'; readonly query: string }
  | { readonly kind: 'key'; readonly key: string | null };

const NO_FILTER: ShortcutFilter = { kind: 'words', query: '' };

/** 一条快捷键生效的键，按当前系统写好；用户设成「不用」了是空的。 */
export function keyLabelsOf(
  shortcut: CatalogedShortcut,
  keyboard: KeyboardSettings,
): readonly string[] {
  return keysOf(shortcut, keyboard).map((key) => formatShortcut(key, keyboard.platform));
}

/** 用户改过的那几条的 id：索引底下数条数，「全部恢复默认」恢复的就是它们。 */
export function changedIdsOf(
  groups: readonly ShortcutGroup[],
  keyboard: KeyboardSettings,
): readonly string[] {
  return groups
    .flatMap(({ shortcuts }) => shortcuts)
    .filter((shortcut) => isChanged(shortcut, keyboard))
    .map(({ id }) => id);
}

/** 左栏「快捷键」后面的蓝点（需求 0300）：有改过的键（含改成不用的）就有，总览页那一行写改过几条。 */
export function shortcutsBadgeSourceOf(
  shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>,
  config: ConfigStore,
  platform: KeyboardPlatform,
): SettingsBadgeSource {
  return {
    get: () => {
      const changed = changedIdsOf(shortcuts.list(), keyboardSettingsOf(config, platform));
      return changedBadgeOf(changed.length, 'changedShortcuts');
    },
    subscribe: (listener) => {
      const stopCatalog = shortcuts.subscribe(listener);
      const stopConfig = config.watch(keybindingsConfig, listener);
      return () => {
        stopCatalog();
        stopConfig();
      };
    },
  };
}

/**
 * 一条在什么时候管用，一组里按它分小节（设置稿第 4.3 节）：设置自己的命令只在设置开着时，别的照登记的层（在哪都能按、
 * 焦点在卡上、组件有焦点、弹层开着）。
 */
export type ShortcutWhen = 'global' | 'card' | 'settings' | 'content' | 'popup';

const WHEN_ORDER: readonly ShortcutWhen[] = ['global', 'card', 'settings', 'content', 'popup'];

/** 一组里的一小节：什么时候管用、有哪几条。 */
export interface ShortcutSection {
  readonly when: ShortcutWhen;
  readonly shortcuts: readonly CatalogedShortcut[];
}

function whenOf(shortcut: CatalogedShortcut): ShortcutWhen {
  return isSettingsOnly(shortcut) ? 'settings' : shortcut.layer;
}

/** 一组照什么时候管用分成几小节，按在哪都能按、焦点在卡上、设置开着时……排；一小节里照登记的先后。 */
export function shortcutSectionsOf(group: ShortcutGroup): readonly ShortcutSection[] {
  return WHEN_ORDER.map((when) => ({
    when,
    shortcuts: group.shortcuts.filter((shortcut) => whenOf(shortcut) === when),
  })).filter(({ shortcuts }) => shortcuts.length > 0);
}

/** 照什么认一条：键按这块键盘写，名字由 `textOf` 按现在的语言写成字。 */
export interface ShortcutReading {
  readonly keyboard: KeyboardSettings;
  readonly textOf: (text: DisplayText) => string;
}

/** 照过滤留下的几组，每组只留对得上的几条，一条都没有的组不要。 */
export function visibleGroupsOf(
  groups: readonly ShortcutGroup[],
  filter: ShortcutFilter,
  reading: ShortcutReading,
): readonly ShortcutGroup[] {
  const isShown = shownTestOf(filter, reading);
  return groups
    .map((group) => ({ ...group, shortcuts: group.shortcuts.filter(isShown) }))
    .filter(({ shortcuts }) => shortcuts.length > 0);
}

/**
 * 不是快捷键的几行（手势和滚轮）照过滤留不留：按键找、写成组合键时都不留（它们没有键可比），别的跟快捷键一样每个词都要在
 * `texts` 里出现。
 */
export function isTextShown(
  texts: readonly string[],
  filter: ShortcutFilter,
  platform: KeyboardPlatform,
): boolean {
  if (filter.kind === 'key' || shortcutInQuery(filter.query, platform) !== undefined) {
    return false;
  }
  return hasEveryWord(texts, searchWordsOf(filter.query, platform));
}

function hasEveryWord(texts: readonly string[], words: readonly string[]): boolean {
  const haystack = texts.join(LINE_BREAK).toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// 按键找、整句写成组合键（cmd f）时比键，一个不差：⌘F 不该连 ⌃⌘F 一起列出来；别的跟设置的全局搜索一样，每个词都要在
// 名字或键里出现
function shownTestOf(
  filter: ShortcutFilter,
  { keyboard, textOf }: ShortcutReading,
): (shortcut: CatalogedShortcut) => boolean {
  if (filter.kind === 'key') {
    const { key } = filter;
    return (shortcut) => key === null || keysOf(shortcut, keyboard).includes(key);
  }
  const typedKey = shortcutInQuery(filter.query, keyboard.platform);
  if (typedKey !== undefined) {
    return (shortcut) => keyLabelsOf(shortcut, keyboard).includes(typedKey);
  }
  const words = searchWordsOf(filter.query, keyboard.platform);
  return (shortcut) =>
    hasEveryWord([textOf(shortcut.title), ...keyLabelsOf(shortcut, keyboard)], words);
}

/** 每条快捷键都能按名字、键、在哪一处搜到；点了开到这一页、滚到那一条亮一下（需求 0292：只有一层）。 */
export function shortcutSearchItems(
  groups: readonly ShortcutGroup[],
  keyboard: KeyboardSettings,
): readonly SettingsSearchItem[] {
  return groups.flatMap((group) =>
    group.shortcuts.map((shortcut) => ({
      title: shortcut.title,
      under: group.title,
      detail: keyLabelsOf(shortcut, keyboard).join(KEY_SEPARATOR),
      path: [],
      hints: { row: shortcut.id },
    })),
  );
}

/** 「快捷键」一页显示什么（需求 0292：只有一层）。 */
export interface ShortcutsState {
  /** 各处的快捷键，照命令登记表。 */
  readonly groups: readonly ShortcutGroup[];
  /** 存改过的键的配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  /** 要滚出来亮一下的那一条：搜索跳过来。 */
  readonly revealed: RevealedRow;
  /** 正在改的那一条、那一个键；同一时间只有一个。 */
  readonly editing: ShortcutEditState | null;
  readonly filter: ShortcutFilter;
  /** 最近一次没改成的原因；改成了、重新开始改了是 `null`。 */
  readonly failure: SaveFailure | null;
}

const shortcutsParams = z.object({});
const noInput = z.object({});
const nothing = z.void();

const SHORTCUTS_COMMANDS = {
  reveal: revealCommandOf(shortcutsParams, REVEAL_ROW_DESCRIPTION),
  edit: {
    input: z.object({ id: z.string(), slot: z.number().int().nonnegative().optional() }),
    output: nothing,
    describe: '点了一条的第 slot 个键帽（不给 slot 是「＋」再加一个）：那里变成蓝框等用户按',
    visibility: 'internal',
    risk: 'read',
  },
  closeEdit: {
    input: noInput,
    output: nothing,
    describe: '不改了：收起这次改动，键帽回原样',
    visibility: 'internal',
    risk: 'read',
  },
  listen: {
    input: noInput,
    output: nothing,
    describe: '撞了以后换一个键：回到蓝框接着录，不动别人',
    visibility: 'internal',
    risk: 'read',
  },
  tryKey: {
    input: z.object({ key: z.string() }),
    output: nothing,
    describe: '用录到的这个键：能用就存；不让用、同一处有人用时先不存，记下来给用户看',
    visibility: 'internal',
    risk: 'privileged',
  },
  takeOver: {
    input: noInput,
    output: nothing,
    describe: '把录到的、同一处有人用的那个键拿过来，那一条就少了它',
    visibility: 'internal',
    risk: 'privileged',
  },
  removeKey: {
    input: noInput,
    output: nothing,
    describe: '去掉正在改的那个键，去光了就是不用',
    visibility: 'internal',
    risk: 'privileged',
  },
  reset: {
    input: z.object({ id: z.string() }),
    output: nothing,
    describe: '这一条恢复默认的键',
    visibility: 'internal',
    risk: 'privileged',
  },
  resetAll: {
    input: noInput,
    output: nothing,
    describe: '改过的全部恢复默认的键',
    visibility: 'internal',
    risk: 'privileged',
  },
  filter: {
    input: z.object({ query: z.string() }),
    output: nothing,
    describe: '照名字或写成组合键的样子滤这一页，空的是不滤',
    visibility: 'internal',
    risk: 'read',
  },
  findByKey: {
    input: noInput,
    output: nothing,
    describe: '按键找：等用户按下组合键，先都列着',
    visibility: 'internal',
    risk: 'read',
  },
  filterByKey: {
    input: z.object({ key: z.string() }),
    output: nothing,
    describe: '按键找：只列用这个键的',
    visibility: 'internal',
    risk: 'read',
  },
} as const;

interface ShortcutsSelf {
  readonly getState: () => ShortcutsState;
  readonly setState: (next: ShortcutsState) => void;
}

/**
 * 对正在改的那一个做一件事，照结果定这一行接下来显示什么：存了就收起，没存成收起、说为什么，要问的接着问。存的时候用户点了
 * 别的键帽也不用另外判：同一个模型的命令按调用顺序一条条跑，那一下等这件做完才开（0292 一审 S1）。
 */
async function onEditing(
  { getState, setState }: ShortcutsSelf,
  act: (editing: ShortcutEditState) => Promise<EditOutcome>,
): Promise<void> {
  const { editing } = getState();
  if (editing === null) {
    return;
  }
  const outcome = await act(editing);
  const failure = outcome.kind === 'failed' ? outcome.failure : null;
  const next = outcome.kind === 'asking' ? { ...editing, attempt: outcome.attempt } : null;
  setState({ ...getState(), editing: next, failure });
}

/**
 * 清单、按键变了以后正在改的那一条：跟着重算；那一条没了、正在换的那个键没了（别处去掉了，或者自己刚 ⌫ 去掉、存的时候配置
 * 先变了）就收起。
 */
function refreshedEditing(
  editing: ShortcutEditState | null,
  context: ShortcutContext,
): ShortcutEditState | null {
  if (editing === null) {
    return null;
  }
  const shown = shownShortcutOf(editing.id, context);
  const isSlotGone = editing.slot !== null && editing.slot >= shown.keys.length;
  if (shown.located === null || isSlotGone) {
    return null;
  }
  return { ...editing, ...shown };
}

/** 改键、恢复默认那几条命令做的事。 */
function editCommandsOf(editor: KeyEditor) {
  return {
    edit: ({ id, slot }: { id: string; slot?: number | undefined }, self: ShortcutsSelf) => {
      const { filter } = self.getState();
      // 「按键找」还在等按键时点了键帽：录的是这一条的键，按键找就不等了
      const isFindingKey = filter.kind === 'key' && filter.key === null;
      self.setState({
        ...self.getState(),
        editing: startEditing(id, slot, editor.context()),
        filter: isFindingKey ? NO_FILTER : filter,
        failure: null,
      });
    },
    closeEdit: (_input: unknown, { getState, setState }: ShortcutsSelf) => {
      setState({ ...getState(), editing: null });
    },
    listen: (_input: unknown, { getState, setState }: ShortcutsSelf) => {
      const { editing } = getState();
      if (editing !== null) {
        setState({ ...getState(), editing: { ...editing, attempt: LISTENING } });
      }
    },
    tryKey: ({ key }: { key: string }, self: ShortcutsSelf) =>
      onEditing(self, (editing) => editor.tryKey(editing, key)),
    takeOver: (_input: unknown, self: ShortcutsSelf) =>
      onEditing(self, (editing) => editor.takeOver(editing)),
    removeKey: (_input: unknown, self: ShortcutsSelf) =>
      onEditing(self, (editing) => editor.removeKey(editing)),
    reset: async ({ id }: { id: string }, { getState, setState }: ShortcutsSelf) => {
      const failure = await editor.reset([id]);
      setState({ ...getState(), failure });
    },
    resetAll: async (_input: unknown, { getState, setState }: ShortcutsSelf) => {
      const { groups, keyboard } = editor.context();
      const failure = await editor.reset(changedIdsOf(groups, keyboard));
      setState({ ...getState(), failure });
    },
  };
}

// 滤的时候不改键，免得录键吃掉打的字
function setFilter(filter: ShortcutFilter, { getState, setState }: ShortcutsSelf): void {
  setState({ ...getState(), filter, editing: null });
}

/** 过滤那几条命令做的事。 */
function filterCommandsOf() {
  return {
    filter: ({ query }: { query: string }, self: ShortcutsSelf) =>
      setFilter({ kind: 'words', query }, self),
    findByKey: (_input: unknown, self: ShortcutsSelf) =>
      setFilter({ kind: 'key', key: null }, self),
    filterByKey: ({ key }: { key: string }, self: ShortcutsSelf) =>
      setFilter({ kind: 'key', key }, self),
  };
}

/**
 * 「快捷键」一页的模型（需求 0292）：各处的快捷键一组组列完，在键帽上原地改，这一页自己能滤。命令和键经内核的命令登记表
 * 门面拿（需求 0283，装的时候交进来）；`platform` 是这块键盘按哪个系统认，改的也是这个系统的那张表。
 */
export function shortcutsModelOf(
  platform: KeyboardPlatform,
  shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>,
) {
  return defineModel({
    type: 'openatelier.settings/shortcuts',
    params: shortcutsParams,
    commands: SHORTCUTS_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const editor = new KeyEditor(ctx, platform, shortcuts);
      const listed = (): Pick<ShortcutsState, 'groups' | 'problems'> => ({
        groups: shortcuts.list(),
        problems: ctx.config.problems(keybindingsConfig),
      });
      const state: ShortcutsState = {
        ...listed(),
        revealed: NOTHING_REVEALED,
        editing: null,
        filter: NO_FILTER,
        failure: null,
      };
      return {
        state,
        commands: {
          // 跳到一条时把过滤清掉，免得要露出来的那一条正被滤掉
          reveal: ({ hints }, { getState, setState }) => {
            const revealed = revealRow(getState().revealed, hints);
            setState({ ...getState(), revealed, filter: NO_FILTER });
          },
          ...editCommandsOf(editor),
          ...filterCommandsOf(),
        },
        start: (self) => {
          const update = (): void => {
            const current = self.getState();
            const editing = refreshedEditing(current.editing, editor.context());
            self.setState({ ...current, ...listed(), editing });
          };
          self.signal.onCancel(shortcuts.subscribe(update));
          self.signal.onCancel(ctx.config.watch(keybindingsConfig, update));
        },
      };
    },
  });
}
