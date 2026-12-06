import {
  defineModel,
  keybindingsConfig,
  keyboardSettingsOf,
  z,
  type CatalogedShortcut,
  type ConfigChange,
  type Context,
  type KeyboardPlatform,
} from '@openatelier/sdk';
import { revealCommand } from './revealed-row.ts';
import { saveFailureOf, type SaveFailure } from './saving.ts';
import {
  areDefaultKeys,
  checkKey,
  findShortcut,
  isChanged,
  keysOf,
  overlapsOf,
  type KeyOverlap,
  type LocatedShortcut,
  type RefusalReason,
  type ShortcutContext,
} from './shortcut-rules.ts';

/** 场景：改一条快捷键。 */
export const SHORTCUT_EDIT_KIND = 'openatelier.settings/shortcut-edit';

/** 加键加到哪一步：没在加、等用户按、按的不能用、按的在同一处有人用。 */
export type KeyAttempt =
  | { readonly kind: 'idle' }
  | { readonly kind: 'listening' }
  | { readonly kind: 'refused'; readonly key: string; readonly reason: RefusalReason }
  | { readonly kind: 'taken'; readonly key: string; readonly holder: CatalogedShortcut };

interface ShownShortcut {
  /** 这一条在清单里的样子；声明它的插件卸掉了是 `null`。 */
  readonly located: LocatedShortcut | null;
  /** 生效的键，按这个系统写全；空的是「不用」。 */
  readonly keys: readonly string[];
  readonly isChanged: boolean;
  readonly overlaps: readonly KeyOverlap[];
}

/** 改一条快捷键的那张卡显示什么。 */
export interface ShortcutEditState extends ShownShortcut {
  readonly id: string;
  readonly attempt: KeyAttempt;
  /** 最近一次没改成的原因；改成了、重新录了是 `null`。 */
  readonly failure: SaveFailure | null;
}

/** 一条快捷键换成哪几个键。 */
interface KeysChange {
  readonly shortcut: CatalogedShortcut;
  readonly keys: readonly string[];
}

const IDLE: KeyAttempt = { kind: 'idle' };
const LISTENING: KeyAttempt = { kind: 'listening' };
const NOTHING_SHOWN: ShownShortcut = { located: null, keys: [], isChanged: false, overlaps: [] };
const noInput = z.object({});
const keyInput = z.object({ key: z.string() });
const nothing = z.void();

function shownShortcutOf(id: string, context: ShortcutContext): ShownShortcut {
  const located = findShortcut(context.groups, id);
  if (located === undefined) {
    return NOTHING_SHOWN;
  }
  return {
    located,
    keys: keysOf(located.shortcut, context.keyboard),
    isChanged: isChanged(located.shortcut, context.keyboard),
    overlaps: overlapsOf(located, context),
  };
}

const EDIT_COMMANDS = {
  reveal: revealCommand,
  listen: {
    input: noInput,
    output: nothing,
    describe: '开始等用户按下想加的键',
    visibility: 'internal',
    risk: 'read',
  },
  stop: {
    input: noInput,
    output: nothing,
    describe: '不加了：不再等按键，也不管刚才按的那个',
    visibility: 'internal',
    risk: 'read',
  },
  tryKey: {
    input: keyInput,
    output: nothing,
    describe: '加上这个键；不能用、同一处有人用时先不加，记下来给用户看',
    visibility: 'internal',
    risk: 'privileged',
  },
  takeOver: {
    input: noInput,
    output: nothing,
    describe: '把刚才按的、同一处有人用的那个键换过来，那一条就少了它',
    visibility: 'internal',
    risk: 'privileged',
  },
  removeKey: {
    input: keyInput,
    output: nothing,
    describe: '去掉一个键，去光了就是不用',
    visibility: 'internal',
    risk: 'privileged',
  },
  reset: {
    input: noInput,
    output: nothing,
    describe: '恢复默认的键',
    visibility: 'internal',
    risk: 'privileged',
  },
} as const;

/** 这张卡的状态，命令都经它读、改。 */
interface EditSelf {
  getState(): ShortcutEditState;
  setState(next: ShortcutEditState): void;
}

/** 改一条快捷键的那几个命令做的事：查、存、把没改成的原因记给用户看。 */
class KeyEditor {
  private readonly ctx: Context;
  private readonly platform: KeyboardPlatform;

  constructor(ctx: Context, platform: KeyboardPlatform) {
    this.ctx = ctx;
    this.platform = platform;
  }

  /** 现在有哪些快捷键、各是什么键。 */
  context(): ShortcutContext {
    return {
      groups: this.ctx.shortcuts.list(),
      keyboard: keyboardSettingsOf(this.ctx.config, this.platform),
    };
  }

  async tryKey(self: EditSelf, key: string): Promise<void> {
    const { located, keys } = self.getState();
    if (located === null) {
      return;
    }
    const check = checkKey({ key, target: located }, this.context());
    if (check.kind === 'refused' || check.kind === 'taken') {
      self.setState({ ...self.getState(), attempt: { ...check, key } });
      return;
    }
    const isNew = check.kind === 'free';
    await this.save(self, isNew ? [{ shortcut: located.shortcut, keys: [...keys, key] }] : []);
  }

  async takeOver(self: EditSelf): Promise<void> {
    const { located, keys, attempt } = self.getState();
    if (located === null || attempt.kind !== 'taken') {
      return;
    }
    const { key, holder } = attempt;
    const holderKeys = keysOf(holder, this.context().keyboard);
    await this.save(self, [
      { shortcut: holder, keys: holderKeys.filter((each) => each !== key) },
      { shortcut: located.shortcut, keys: [...keys, key] },
    ]);
  }

  async removeKey(self: EditSelf, key: string): Promise<void> {
    const { located, keys } = self.getState();
    if (located !== null) {
      const kept = keys.filter((each) => each !== key);
      await this.save(self, [{ shortcut: located.shortcut, keys: kept }]);
    }
  }

  async reset(self: EditSelf): Promise<void> {
    const { located } = self.getState();
    if (located !== null) {
      const defaults = keysOf(located.shortcut, { platform: this.platform, overrides: {} });
      await this.save(self, [{ shortcut: located.shortcut, keys: defaults }]);
    }
  }

  // 一起存，要么都改要么都不改；刚才录的那一步到此为止
  private async save(self: EditSelf, changes: readonly KeysChange[]): Promise<void> {
    self.setState({ ...self.getState(), attempt: IDLE, failure: null });
    if (changes.length === 0) {
      return;
    }
    try {
      const configChanges = changes.map((change) => this.configChangeOf(change));
      await this.ctx.config.update(keybindingsConfig, configChanges);
    } catch (error) {
      this.ctx.logger('settings').warn('快捷键没改成', error);
      self.setState({ ...self.getState(), failure: saveFailureOf(error) });
    }
  }

  // 跟默认一样就去掉这一项，以后默认键变了也跟着变
  private configChangeOf({ shortcut, keys }: KeysChange): ConfigChange {
    const path = ['overrides', this.platform, shortcut.id];
    return areDefaultKeys(keys, shortcut, this.context().keyboard)
      ? { op: 'remove', path }
      : { op: 'set', path, value: [...keys] };
  }
}

/** 改一条快捷键的模型；`platform` 是这块键盘按哪个系统认，改的也是这个系统的那张表。 */
export function createShortcutEditModel(platform: KeyboardPlatform) {
  return defineModel({
    type: SHORTCUT_EDIT_KIND,
    params: z.object({ id: z.string() }),
    commands: EDIT_COMMANDS,
    identity: (state: ShortcutEditState) => ({ id: state.id }),
    create(ctx: Context, { id }: { id: string }) {
      const editor = new KeyEditor(ctx, platform);
      const state: ShortcutEditState = {
        id,
        ...shownShortcutOf(id, editor.context()),
        attempt: IDLE,
        failure: null,
      };
      return {
        state,
        commands: {
          // 一张卡就是一条快捷键，打开了就看得见
          reveal: () => undefined,
          listen: (_input, { getState, setState }) => {
            setState({ ...getState(), attempt: LISTENING, failure: null });
          },
          stop: (_input, { getState, setState }) => {
            setState({ ...getState(), attempt: IDLE });
          },
          tryKey: ({ key }, self) => editor.tryKey(self, key),
          takeOver: (_input, self) => editor.takeOver(self),
          removeKey: ({ key }, self) => editor.removeKey(self, key),
          reset: (_input, self) => editor.reset(self),
        },
        start: (self) => {
          const update = (): void =>
            self.setState({ ...self.getState(), ...shownShortcutOf(id, editor.context()) });
          self.signal.onCancel(ctx.shortcuts.subscribe(update));
          self.signal.onCancel(ctx.config.watch(keybindingsConfig, update));
        },
      };
    },
  });
}
