import type { JsonValue } from '@openatelier/protocol';
import { assertCardColor, type CardColor } from './card-type.ts';
import type { DisplayText } from './messages.ts';
import { assertTypeId } from './type-id.ts';

/**
 * 设置里一张卡的宽度档位：列表、详情、预览、表单、宽表。各是多少像素由外壳定，窗口变宽变窄都不变，
 * 放不下时整排横着滚。
 */
export const SETTINGS_CARD_WIDTHS = ['list', 'detail', 'preview', 'form', 'wide'] as const;

/** 设置里一张卡的宽度档位，见 {@link SETTINGS_CARD_WIDTHS}。 */
export type SettingsCardWidth = (typeof SETTINGS_CARD_WIDTHS)[number];

/** 设置页签起始的一列：多宽，从上到下放哪几个组件（组件 id），几张平分高度。 */
export interface SettingsColumnSpec {
  readonly width: SettingsCardWidth;
  readonly components: readonly string[];
}

/** 往右开的一步，就是一次打开请求的 `kind` 和 `target`。 */
export interface SettingsStep {
  readonly kind: string;
  readonly target: JsonValue;
}

/** 设置里能被搜到的一项。 */
export interface SettingsSearchItem {
  readonly title: DisplayText;
  /** 在页签里的哪一处，显示在名字下面，也参与搜索。 */
  readonly under?: DisplayText | undefined;
  /** 显示在右边，也参与搜索，比如快捷键的键。 */
  readonly detail?: DisplayText | undefined;
  /** 点了以后从起始的卡依次往右开到哪；空的就停在起始的卡上。 */
  readonly path: readonly SettingsStep[];
  /** 交给最后那张卡的 `reveal`，比如滚到哪一行；`path` 是空的就交给起始的、有 `reveal` 的每一张。 */
  readonly hints?: JsonValue | undefined;
}

/**
 * 一个设置页签（需求 0048）：左边第一张卡里的一项。点开以后摆哪几张卡、左右还是上下、能搜到什么，都由提供方写；
 * 卡里的内容是照常登记在 `ctx.components` 的组件。
 */
export interface SettingsTabDefinition {
  /** `<插件 id>/<名字>`。 */
  readonly id: string;
  readonly title: DisplayText;
  /** 图标名，见 `@openatelier/ui` 的图标表。 */
  readonly icon: string;
  readonly color: CardColor;
  /** 点开页签先摆的卡，从左到右；它们的参数都是 `{}`。 */
  readonly columns: readonly SettingsColumnSpec[];
  /**
   * 摆好以后再依次往右开什么，比如列表的第一项；不写就不开。起始要开的卡写在这里，不要在模型的 `start` 里开：
   * 那时框架还认不出是哪张卡发起的。
   */
  readonly initialPath?: (() => readonly SettingsStep[]) | undefined;
  /** 能被搜到的东西，每次搜索现取；不写就只搜得到页签名。 */
  readonly search?: (() => readonly SettingsSearchItem[]) | undefined;
}

/**
 * 检查宽度档位。
 * @throws 不在 {@link SETTINGS_CARD_WIDTHS} 里时，错误信息里带上用在哪（`usage`）
 */
export function assertSettingsCardWidth(width: SettingsCardWidth, usage: string): void {
  // 插件不一定用 TypeScript 写，类型挡不住任意字符串，这里再查一遍
  const isKnownWidth: boolean = SETTINGS_CARD_WIDTHS.some((each) => each === width);
  if (!isKnownWidth) {
    throw new Error(`${usage}的宽度「${width}」要是这几种之一：${SETTINGS_CARD_WIDTHS.join('、')}`);
  }
}

/**
 * 定义一个设置页签。
 * @throws id、组件 id 写法不对，颜色、宽度不在给定的几种里，一列都没有、某一列里没有卡时
 */
export function defineSettingsTab(definition: SettingsTabDefinition): SettingsTabDefinition {
  const { id, columns } = definition;
  assertTypeId(id, '设置页签');
  assertCardColor(definition.color, `设置页签 ${id}`);
  if (columns.length === 0) {
    throw new Error(`设置页签 ${id} 至少要摆一列`);
  }
  for (const column of columns) {
    assertSettingsCardWidth(column.width, `设置页签 ${id} `);
    if (column.components.length === 0) {
      throw new Error(`设置页签 ${id} 每一列至少一张卡`);
    }
    column.components.forEach((componentId) =>
      assertTypeId(componentId, `设置页签 ${id} 摆的组件`),
    );
  }
  return definition;
}

/** 设置页签登记表 `ctx.settingsTabs`。登记是插件的副作用：插件卸掉时页签自动撤掉，正看着它就回到第一个页签。 */
export interface SettingsTabRegistry {
  /**
   * 登记一个设置页签；返回撤掉登记的函数。设置插件自己登记的归「系统」，别的都归「组件」，由框架从登记方认。
   * @throws 同一个页签 id 已经登记过时
   */
  register(tab: SettingsTabDefinition): () => Promise<void>;
}

/** {@link SettingsService.open} 打开到页签里的哪儿。 */
export interface SettingsDestination {
  /** 从起始的卡依次往右开什么；不写、空的就停在页签现在的样子。 */
  readonly path?: readonly SettingsStep[] | undefined;
  /** 交给最后那张卡的 `reveal`；`path` 是空的就交给起始的、有 `reveal` 的每一张。 */
  readonly hints?: JsonValue | undefined;
}

/** 设置页 `ctx.settings`：从别处打开设置。设置里的卡往右开下一张用 `ctx.open.request`，不用它。 */
export interface SettingsService {
  /**
   * 打开设置到某个页签，再依次往右开；最后那张卡的模型建好（或者建失败）时兑现。走不通的那一步记日志，停在它前面。
   * @throws（Promise 失败）没有这个页签时
   */
  open(tabId: string, destination?: SettingsDestination): Promise<void>;
}

declare module 'cordis' {
  interface Context {
    settingsTabs: SettingsTabRegistry;
    settings: SettingsService;
  }
}
