import {
  defineModel,
  formatShortcut,
  keybindingsConfig,
  z,
  type CatalogedShortcut,
  type ConfigProblem,
  type Context,
  type KeyboardSettings,
  type SettingsSearchItem,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { revealCommand } from './revealed-row.ts';
import { SHORTCUT_EDIT_KIND } from './shortcut-edit.ts';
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

/** 每条快捷键都能按名字、键、在哪一处搜到；点了直接开到改它的那张卡。 */
export function shortcutSearchItems(
  groups: readonly ShortcutGroup[],
  keyboard: KeyboardSettings,
): readonly SettingsSearchItem[] {
  return groups.flatMap((group) =>
    group.shortcuts.map((shortcut) => ({
      title: shortcut.title,
      under: group.title,
      detail: keyLabelsOf(shortcut, keyboard).join(KEY_SEPARATOR),
      path: [
        { kind: SHORTCUT_GROUP_KIND, target: { owner: group.owner } },
        { kind: SHORTCUT_EDIT_KIND, target: { id: shortcut.id } },
      ],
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
  /** 存改过的键的配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
}

/** 一处的全部快捷键，点一条在右边改。 */
export const shortcutGroupModel = defineModel({
  type: SHORTCUT_GROUP_KIND,
  params: z.object({ owner: z.string() }),
  commands: {
    reveal: revealCommand,
    edit: {
      input: z.object({ id: z.string() }),
      output: z.void(),
      describe: '在右边打开改这一条的卡',
      visibility: 'internal',
      risk: 'read',
    },
  },
  identity: (state: ShortcutGroupState) => ({ owner: state.owner }),
  create(ctx: Context, { owner }: { owner: string }) {
    const stateNow = (): ShortcutGroupState => ({
      owner,
      group: ctx.shortcuts.list().find((group) => group.owner === owner) ?? null,
      problems: ctx.config.problems(keybindingsConfig),
    });
    return {
      state: stateNow(),
      commands: {
        // 要说到某一条时，路径直接走到改它的那张卡，这一张没有别的要露出来
        reveal: () => undefined,
        edit: async ({ id }) => {
          await ctx.open.request({ kind: SHORTCUT_EDIT_KIND, target: { id } });
        },
      },
      start: (self) => {
        const update = (): void => self.setState(stateNow());
        self.signal.onCancel(ctx.shortcuts.subscribe(update));
        self.signal.onCancel(ctx.config.watch(keybindingsConfig, update));
      },
    };
  },
});
