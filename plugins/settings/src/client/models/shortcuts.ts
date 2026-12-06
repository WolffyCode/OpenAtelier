import {
  defineModel,
  effectiveKeys,
  formatShortcut,
  z,
  type CatalogedShortcut,
  type Context,
  type KeyboardSettings,
  type SettingsSearchItem,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { NOTHING_REVEALED, revealCommand, revealRow, type RevealedRow } from './revealed-row.ts';

/** 场景：打开一处（外壳、一个组件、一个弹层）的全部快捷键。 */
export const SHORTCUT_GROUP_KIND = 'openatelier.settings/shortcut-group';

const KEY_SEPARATOR = ' ';

/** 一条快捷键生效的键，按当前系统写好；用户设成「不用」了是空的。 */
export function keyLabelsOf(
  shortcut: CatalogedShortcut,
  keyboard: KeyboardSettings,
): readonly string[] {
  const keys = effectiveKeys(shortcut.id, shortcut.keys, keyboard.overrides);
  return keys.map((key) => formatShortcut(key, keyboard.platform));
}

/** 每条快捷键都能按名字、键、在哪一处搜到。 */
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

/** 左边的列表：快捷键按在哪一处声明的分开。右边正开着哪一处由外壳告诉视图，这里不记。 */
export const shortcutOwnersModel = defineModel({
  type: 'openatelier.settings/shortcut-owners',
  params: z.object({}),
  commands: {
    open: {
      input: z.object({ owner: z.string() }),
      output: z.void(),
      describe: '在右边打开这一处的快捷键',
      visibility: 'internal',
      risk: 'read',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: { groups: ctx.shortcuts.list() },
      commands: {
        open: async ({ owner }) => {
          await ctx.open.request({ kind: SHORTCUT_GROUP_KIND, target: { owner } });
        },
      },
      start: (self) => {
        const update = (): void => self.setState({ groups: ctx.shortcuts.list() });
        self.signal.onCancel(ctx.shortcuts.subscribe(update));
      },
    };
  },
});

/** 一处的全部快捷键；`group` 是 `null` 时这一处现在没有快捷键（插件卸掉了）。 */
export interface ShortcutGroupState {
  readonly owner: string;
  readonly group: ShortcutGroup | null;
  readonly revealed: RevealedRow;
}

/** 一处的全部快捷键，现在只能看。 */
export const shortcutGroupModel = defineModel({
  type: SHORTCUT_GROUP_KIND,
  params: z.object({ owner: z.string() }),
  commands: { reveal: revealCommand },
  identity: (state: ShortcutGroupState) => ({ owner: state.owner }),
  create(ctx: Context, { owner }: { owner: string }) {
    const findGroup = (): ShortcutGroup | null =>
      ctx.shortcuts.list().find((group) => group.owner === owner) ?? null;
    const state: ShortcutGroupState = { owner, group: findGroup(), revealed: NOTHING_REVEALED };
    return {
      state,
      commands: {
        reveal: ({ hints }, { getState, setState }) => {
          const revealed = revealRow(getState().revealed, hints);
          setState({ ...getState(), revealed });
        },
      },
      start: (self) => {
        const update = (): void => self.setState({ ...self.getState(), group: findGroup() });
        self.signal.onCancel(ctx.shortcuts.subscribe(update));
      },
    };
  },
});
