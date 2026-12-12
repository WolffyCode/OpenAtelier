import {
  keybindingsConfig,
  keyboardSettingsOf,
  z,
  type CatalogedShortcut,
  type ConfigChange,
  type Context,
  type KeyboardPlatform,
  type ShortcutCatalog,
} from '@openatelier/sdk';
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

/** 表里展开改的那一条显示什么（需求 0052；0081 起在一处的表里展开，不单独开卡）。 */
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
/** 开始等用户按键。 */
export const LISTENING: KeyAttempt = { kind: 'listening' };
const NOTHING_SHOWN: ShownShortcut = { located: null, keys: [], isChanged: false, overlaps: [] };
const noInput = z.object({});
const keyInput = z.object({ key: z.string() });
const nothing = z.void();

/** 这一条现在在清单里的样子、生效的键、跟别处撞上的；别处改了、手改了文件时重算。 */
export function shownShortcutOf(id: string, context: ShortcutContext): ShownShortcut {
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

/** 展开一条开始改：还没开始录。 */
export function startEditing(id: string, context: ShortcutContext): ShortcutEditState {
  return { id, ...shownShortcutOf(id, context), attempt: IDLE, failure: null };
}

/** 改键的命令：展开、收起，和原来改键卡的那几个；没展开时都不做事。 */
export const EDIT_COMMANDS = {
  edit: {
    input: z.object({ id: z.string() }),
    output: nothing,
    describe: '在这一条下面展开改键；已经展开的是它就收起',
    visibility: 'internal',
    risk: 'read',
  },
  closeEdit: {
    input: noInput,
    output: nothing,
    describe: '收起改键',
    visibility: 'internal',
    risk: 'read',
  },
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

/** 正在改的那一条的状态，命令都经它读、改。 */
export interface EditSelf {
  getState(): ShortcutEditState;
  setState(next: ShortcutEditState): void;
}

/** 改一条快捷键的那几个命令做的事：查、存、把没改成的原因记给用户看。 */
export class KeyEditor {
  private readonly ctx: Context;
  private readonly platform: KeyboardPlatform;
  private readonly shortcuts: Pick<ShortcutCatalog, 'list'>;

  constructor(ctx: Context, platform: KeyboardPlatform, shortcuts: Pick<ShortcutCatalog, 'list'>) {
    this.ctx = ctx;
    this.platform = platform;
    this.shortcuts = shortcuts;
  }

  /** 现在有哪些快捷键、各是什么键。 */
  context(): ShortcutContext {
    return {
      groups: this.shortcuts.list(),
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
