import type { ComponentDefinition } from '@openatelier/sdk';
import { readOr } from './component-callback.ts';

type DeclaredMenu = ComponentDefinition['menus'][number];

/** 页签菜单中间那段的一项：组件声明的菜单项，加上它此刻能不能点（需求 0075）。 */
export interface TabMenuItem {
  readonly menu: DeclaredMenu;
  readonly isEnabled: boolean;
}

/** {@link listTabMenuItems} 的参数。 */
export interface ListTabMenuItemsInput {
  readonly component: ComponentDefinition;
  /** 页签模型现在的状态。 */
  readonly state: unknown;
  /** 组件的回调出错时报告给谁（一般是记日志）；第一个参数写成 `menus.<菜单项 id>.<回调名>`。 */
  readonly onError: (callbackName: string, error: unknown) => void;
}

/**
 * 页签菜单中间那段此刻该列的项，按组件声明的先后：`when` 不满足的不列，`isEnabled` 不满足的灰着。
 * 组件的回调出错只影响那一项：`when` 出错不列，`isEnabled` 出错灰着。
 */
export function listTabMenuItems(input: ListTabMenuItemsInput): readonly TabMenuItem[] {
  const { component, state, onError } = input;
  return component.menus.flatMap((menu) => {
    const isListed = readOr(
      () => menu.when?.(state) ?? true,
      false,
      (error) => onError(`menus.${menu.id}.when`, error),
    );
    if (!isListed) {
      return [];
    }
    const isEnabled = readOr(
      () => menu.isEnabled?.(state) ?? true,
      false,
      (error) => onError(`menus.${menu.id}.isEnabled`, error),
    );
    return [{ menu, isEnabled }];
  });
}
