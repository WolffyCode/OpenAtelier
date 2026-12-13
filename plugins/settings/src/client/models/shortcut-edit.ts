import {
  keybindingsConfig,
  keyboardSettingsOf,
  type CatalogedShortcut,
  type ConfigChange,
  type Context,
  type KeyboardPlatform,
  type ShortcutCatalog,
} from '@openatelier/sdk';
import { configSaver, type SaveFailure } from './saving.ts';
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

/**
 * 录键录到哪一步：等用户按、按的不让用（蓝框不收，接着录）、按的在同一处有人用（停下来问：取消、换一个键还是拿过来）。
 */
export type KeyAttempt =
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

/** 正在改的那一条、那一个键（需求 0292：在键帽上原地改）。 */
export interface ShortcutEditState extends ShownShortcut {
  readonly id: string;
  /** 换掉第几个键；`null` 是在最后再加一个（点了「＋」，或者原来是「不用」）。 */
  readonly slot: number | null;
  readonly attempt: KeyAttempt;
}

/** 录到一个键、拿过来、去掉一个键以后怎么样：存了（或者不用存）、没存成、还要用户看一眼（不让用、有人用着）。 */
export type EditOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly failure: SaveFailure }
  | { readonly kind: 'asking'; readonly attempt: KeyAttempt };

/** 一条快捷键换成哪几个键。 */
interface KeysChange {
  readonly shortcut: CatalogedShortcut;
  readonly keys: readonly string[];
}

/** 开始等用户按键。 */
export const LISTENING: KeyAttempt = { kind: 'listening' };
const NOTHING_SHOWN: ShownShortcut = { located: null, keys: [], isChanged: false, overlaps: [] };
const DONE: EditOutcome = { kind: 'done' };
const SHORTCUTS_TAB_NAME = '快捷键';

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

/** 点了一个键帽（`slot` 是第几个）或「＋」（不给 `slot`）：那里变成蓝框，等用户按。 */
export function startEditing(
  id: string,
  slot: number | undefined,
  context: ShortcutContext,
): ShortcutEditState {
  const shown = shownShortcutOf(id, context);
  const isExistingKey = slot !== undefined && slot < shown.keys.length;
  return { id, ...shown, slot: isExistingKey ? slot : null, attempt: LISTENING };
}

/** 录到的键放进去：换掉第 `slot` 个，或者加在最后。 */
function keysWith(keys: readonly string[], slot: number | null, key: string): readonly string[] {
  return slot === null ? [...keys, key] : keys.with(slot, key);
}

/** 改快捷键的那几件事：查、存；结果交回给页模型，由它定这一行接下来显示什么。 */
export class KeyEditor {
  private readonly ctx: Context;
  private readonly platform: KeyboardPlatform;
  private readonly shortcuts: Pick<ShortcutCatalog, 'list'>;
  private readonly save: (changes: readonly ConfigChange[]) => Promise<SaveFailure | null>;

  constructor(ctx: Context, platform: KeyboardPlatform, shortcuts: Pick<ShortcutCatalog, 'list'>) {
    this.ctx = ctx;
    this.platform = platform;
    this.shortcuts = shortcuts;
    this.save = configSaver(ctx, keybindingsConfig, SHORTCUTS_TAB_NAME);
  }

  /** 现在有哪些快捷键、各是什么键。 */
  context(): ShortcutContext {
    return {
      groups: this.shortcuts.list(),
      keyboard: keyboardSettingsOf(this.ctx.config, this.platform),
    };
  }

  /** 录到一个键：能用就存，已经是它的就算了，不让用、有人用着就先问。 */
  async tryKey(editing: ShortcutEditState, key: string): Promise<EditOutcome> {
    const { located, keys, slot } = editing;
    if (located === null) {
      return DONE;
    }
    const check = checkKey({ key, target: located }, this.context());
    if (check.kind === 'refused' || check.kind === 'taken') {
      return { kind: 'asking', attempt: { ...check, key } };
    }
    if (check.kind === 'already') {
      return DONE;
    }
    return this.saveKeys([{ shortcut: located.shortcut, keys: keysWith(keys, slot, key) }]);
  }

  /** 把同一处有人用着的那个键拿过来：两条一起改，那一条就少了它。 */
  async takeOver(editing: ShortcutEditState): Promise<EditOutcome> {
    const { located, keys, slot, attempt } = editing;
    if (located === null || attempt.kind !== 'taken') {
      return DONE;
    }
    const { key, holder } = attempt;
    const holderKeys = keysOf(holder, this.context().keyboard);
    return this.saveKeys([
      { shortcut: holder, keys: holderKeys.filter((each) => each !== key) },
      { shortcut: located.shortcut, keys: keysWith(keys, slot, key) },
    ]);
  }

  /** 去掉正在改的那个键，去光了就是「不用」；在加新的时没有要去掉的。 */
  async removeKey(editing: ShortcutEditState): Promise<EditOutcome> {
    const { located, keys, slot } = editing;
    if (located === null || slot === null) {
      return DONE;
    }
    const kept = keys.filter((_key, index) => index !== slot);
    return this.saveKeys([{ shortcut: located.shortcut, keys: kept }]);
  }

  /** 这几条恢复成默认的键：一起从配置里去掉，以后默认键变了也跟着变。 */
  async reset(ids: readonly string[]): Promise<SaveFailure | null> {
    if (ids.length === 0) {
      return null;
    }
    return this.save(ids.map((id) => ({ op: 'remove', path: ['overrides', this.platform, id] })));
  }

  // 一起存，要么都改要么都不改
  private async saveKeys(changes: readonly KeysChange[]): Promise<EditOutcome> {
    const failure = await this.save(changes.map((change) => this.configChangeOf(change)));
    return failure === null ? DONE : { kind: 'failed', failure };
  }

  // 跟默认一样就去掉这一项，以后默认键变了也跟着变
  private configChangeOf({ shortcut, keys }: KeysChange): ConfigChange {
    const path = ['overrides', this.platform, shortcut.id];
    return areDefaultKeys(keys, shortcut, this.context().keyboard)
      ? { op: 'remove', path }
      : { op: 'set', path, value: [...keys] };
  }
}
