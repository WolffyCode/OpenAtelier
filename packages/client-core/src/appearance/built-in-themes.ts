import type { ThemeDefinition } from '@openatelier/sdk';
import { darkTheme } from './themes/dark.ts';
import { lightTheme } from './themes/light.ts';

/** 外壳自带的两套主题（需求 0103）：启动时经 `ctx.themes` 登记，跟插件的主题走同一张表。 */
export const BUILT_IN_THEMES: readonly ThemeDefinition[] = [darkTheme, lightTheme];
