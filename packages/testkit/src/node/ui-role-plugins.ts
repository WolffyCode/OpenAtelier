// 假界面系统插件（需求 0265）：tests/fixtures/plugins/test-canvas 一份源码，按角色换 id、uiRole，按版本盖掉它怎么起
import type { UiRole } from '@openatelier/protocol';
import type { LayerId } from '@openatelier/sdk';
import { PLUGIN_SOURCES, type PlacedPluginRequest } from './plugin-fixtures.ts';

/** 假插件怎么起：不写的照默认（不抛、不晚、报第一帧、挂到角色对应的那一层）。 */
export interface UiRoleBehaviour {
  /** 页面地址里带这个查询参数时 `apply` 抛错；空字符串是一直抛。 */
  readonly failsWhenQueryHas?: string;
  readonly delayMs?: number;
  readonly shouldReportFirstFrame?: boolean;
}

/** 担这个角色的假插件的 id。 */
export function uiRolePluginId(role: UiRole): string {
  return `openatelier.test-${role}`;
}

/** 假插件根上画的字：`<角色的字> <版本>`，端到端按它认现在跑的是哪一版。 */
export const UI_ROLE_LABELS: Readonly<Record<UiRole, string>> = {
  canvas: '假画布',
  sidebar: '假侧边栏',
  settings: '假设置',
};

const LAYER_OF_ROLE: Readonly<Record<UiRole, LayerId>> = {
  canvas: 'canvas',
  sidebar: 'sidebar',
  settings: 'panel',
};

/** 放进插件仓的一个假界面系统插件：签上测试钥匙（系统插件要签名），这一版照 `behaviour` 起。 */
export function uiRolePlugin(
  role: UiRole,
  version: string,
  behaviour: UiRoleBehaviour = {},
): PlacedPluginRequest {
  const content = {
    label: UI_ROLE_LABELS[role],
    layer: LAYER_OF_ROLE[role],
    failsWhenQueryHas: behaviour.failsWhenQueryHas ?? null,
    delayMs: behaviour.delayMs ?? 0,
    shouldReportFirstFrame: behaviour.shouldReportFirstFrame ?? true,
  };
  return {
    source: PLUGIN_SOURCES.uiRole,
    version,
    isSigned: true,
    overlay: {
      'plugin.json': (original) =>
        JSON.stringify({ ...JSON.parse(original), id: uiRolePluginId(role), uiRole: role }),
      'src/client/behaviour.ts': (original) =>
        original.replace(
          /export const BEHAVIOUR: Behaviour = [\s\S]*$/,
          `export const BEHAVIOUR: Behaviour = ${JSON.stringify(content)};\n`,
        ),
    },
  };
}
