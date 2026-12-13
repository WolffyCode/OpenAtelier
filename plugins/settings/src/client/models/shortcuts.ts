import {
  defineModel,
  formatShortcut,
  keybindingsConfig,
  z,
  type CatalogedShortcut,
  type ConfigProblem,
  type Context,
  type KeyboardPlatform,
  type KeyboardSettings,
  type ShortcutGroup,
  revealCommandOf,
  type ShortcutCatalog,
} from '@openatelier/sdk';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';
import {
  EDIT_COMMANDS,
  KeyEditor,
  LISTENING,
  shownShortcutOf,
  startEditing,
  type EditSelf,
  type ShortcutEditState,
} from './shortcut-edit.ts';
import { keysOf } from './shortcut-rules.ts';

/** 场景：打开一处（外壳、一个组件、一个弹层）的全部快捷键。 */
export const SHORTCUT_GROUP_KIND = 'openatelier.settings/shortcut-group';

const KEY_SEPARATOR = ' ';

/** 一条快捷键生效的键，按当前系统写好；用户设成「不用」了是空的。 */
export function keyLabelsOf(
  shortcut: CatalogedShortcut,
  keyboard: KeyboardSettings,
): readonly string[] {
  return keysOf(shortcut, keyboard).map((key) => formatShortcut(key, keyboard.platform));
}

/** 每条快捷键都能按名字、键、在哪一处搜到；点了开到它那一处的表，那一条亮一下（需求 0081）。 */
export function shortcutSearchItems(
  groups: readonly ShortcutGroup[],
  keyboard: KeyboardSettings,
): readonly SettingsSearchItem[] {
  return groups.flatMap((group) =>
    group.shortcuts.map((shortcut) => ({
      title: shortcut.title,
      under: group.title,
      detail: keyLabelsOf(shortcut, keyboard).join(KEY_SEPARATOR),
      path: [{ kind: SHORTCUT_GROUP_KIND, target: { owner: group.owner } }],
      hints: { row: shortcut.id },
    })),
  );
}

/**
 * 「快捷键」起始那张卡：宽的时候是各处的速查，窄的时候是按所属分的列表（需求 0081）。右边正开着哪一处由外壳告诉
 * 视图，这里不记。
 */
/** 「快捷键」速查的模型；命令和键经内核的命令登记表门面拿（需求 0283，装的时候交进来）。 */
export function shortcutOwnersModelOf(shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>) {
  return defineModel({
    type: 'openatelier.settings/shortcut-owners',
    params: z.object({}),
    commands: {
      open: {
        input: z.object({ owner: z.string(), row: z.string().optional() }),
        output: z.void(),
        describe: '在右边打开这一处的快捷键；给了 row 就让那一条亮一下',
        visibility: 'internal',
        risk: 'read',
      },
    },
    create(ctx: Context, _params: Record<string, never>) {
      return {
        state: { groups: shortcuts.list() },
        commands: {
          open: async ({ owner, row }) => {
            const hints = row === undefined ? {} : { hints: { row } };
            await ctx.open.request({ kind: SHORTCUT_GROUP_KIND, target: { owner }, ...hints });
          },
        },
        start: (self) => {
          const update = (): void => self.setState({ groups: shortcuts.list() });
          self.signal.onCancel(shortcuts.subscribe(update));
        },
      };
    },
  });
}

/** 一处的全部快捷键；`group` 是 `null` 时这一处现在没有快捷键（插件卸掉了）。 */
export interface ShortcutGroupState {
  readonly owner: string;
  readonly group: ShortcutGroup | null;
  /** 存改过的键的配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  /** 要亮一下的那一条：搜索跳过来、速查里点了某一条。 */
  readonly revealed: RevealedRow;
  /** 正在下面展开改键的那一条；同一时间只有一条。 */
  readonly editing: ShortcutEditState | null;
}

interface GroupSelf {
  readonly getState: () => ShortcutGroupState;
  readonly setState: (next: ShortcutGroupState) => void;
}

// 改键的命令只看展开的那一条；存完回来时它要是已经收起或换了一条，就不再写回去
function editSelfOf(self: GroupSelf): EditSelf | null {
  const editing = self.getState().editing;
  if (editing === null) {
    return null;
  }
  return {
    getState: () => self.getState().editing ?? editing,
    setState: (next) => {
      if (self.getState().editing?.id === next.id) {
        self.setState({ ...self.getState(), editing: next });
      }
    },
  };
}

/** 对展开的那一条做一件事；没展开就不做。 */
async function onEditing(self: GroupSelf, act: (edit: EditSelf) => Promise<void> | void) {
  const edit = editSelfOf(self);
  if (edit !== null) {
    await act(edit);
  }
}

/** 改键那几条命令做的事：展开、收起，其余交给 `KeyEditor` 改展开的那一条。 */
function editCommandsOf(editor: KeyEditor) {
  return {
    edit: ({ id }: { id: string }, { getState, setState }: GroupSelf) => {
      const isSame = getState().editing?.id === id;
      setState({ ...getState(), editing: isSame ? null : startEditing(id, editor.context()) });
    },
    closeEdit: (_input: unknown, { getState, setState }: GroupSelf) => {
      setState({ ...getState(), editing: null });
    },
    listen: (_input: unknown, self: GroupSelf) =>
      onEditing(self, (edit) => {
        edit.setState({ ...edit.getState(), attempt: LISTENING, failure: null });
      }),
    stop: (_input: unknown, self: GroupSelf) =>
      onEditing(self, (edit) => {
        edit.setState({ ...edit.getState(), attempt: { kind: 'idle' } });
      }),
    tryKey: ({ key }: { key: string }, self: GroupSelf) =>
      onEditing(self, (edit) => editor.tryKey(edit, key)),
    takeOver: (_input: unknown, self: GroupSelf) =>
      onEditing(self, (edit) => editor.takeOver(edit)),
    removeKey: ({ key }: { key: string }, self: GroupSelf) =>
      onEditing(self, (edit) => editor.removeKey(edit, key)),
    reset: (_input: unknown, self: GroupSelf) => onEditing(self, (edit) => editor.reset(edit)),
  };
}

const shortcutGroupParams = z.object({ owner: z.string() });

/**
 * 一处的全部快捷键排成表，点一条的键在它下面展开改（需求 0081）；`platform` 是这块键盘按哪个系统认，改的也是这个
 * 系统的那张表。
 */
export function createShortcutGroupModel(
  platform: KeyboardPlatform,
  shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>,
) {
  return defineModel({
    type: SHORTCUT_GROUP_KIND,
    params: shortcutGroupParams,
    commands: {
      reveal: revealCommandOf(shortcutGroupParams, REVEAL_ROW_DESCRIPTION),
      ...EDIT_COMMANDS,
    },
    identity: (state: ShortcutGroupState) => ({ owner: state.owner }),
    create(ctx: Context, { owner }: { owner: string }) {
      const editor = new KeyEditor(ctx, platform, shortcuts);
      const listed = (): Pick<ShortcutGroupState, 'group' | 'problems'> => ({
        group: shortcuts.list().find((group) => group.owner === owner) ?? null,
        problems: ctx.config.problems(keybindingsConfig),
      });
      const state: ShortcutGroupState = {
        owner,
        ...listed(),
        revealed: NOTHING_REVEALED,
        editing: null,
      };
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) => {
            setState({ ...getState(), revealed: revealRow(getState().revealed, hints) });
          },
          ...editCommandsOf(editor),
        },
        start: (self) => {
          const update = (): void => {
            const current = self.getState();
            const { editing } = current;
            const shown = editing === null ? null : shownShortcutOf(editing.id, editor.context());
            self.setState({
              ...current,
              ...listed(),
              editing: editing === null || shown === null ? null : { ...editing, ...shown },
            });
          };
          self.signal.onCancel(shortcuts.subscribe(update));
          self.signal.onCancel(ctx.config.watch(keybindingsConfig, update));
        },
      };
    },
  });
}
