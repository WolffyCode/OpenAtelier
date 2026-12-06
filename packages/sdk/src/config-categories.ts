import { defineConfig } from '@openatelier/config';
import { z } from 'zod';
import { LOCALES } from './messages.ts';
import type { ConfigStore } from './config.ts';
import { normalizeShortcut, type KeyboardPlatform, type KeyboardSettings } from './shortcut.ts';

/** 打开应用时显示哪张画布：上次看的那张，或者图标栏里的第一张。 */
export const STARTUP_CANVASES = ['last-canvas', 'first-canvas'] as const;

/** 打开应用时显示哪张画布，见 {@link STARTUP_CANVASES}。 */
export type StartupCanvas = (typeof STARTUP_CANVASES)[number];

/** 「通用」的配置（需求 0050）：文件是 `config/general.json`。 */
export const generalConfig = defineConfig({
  category: 'general',
  version: 1,
  schema: z.object({
    language: z.enum(LOCALES).optional().describe('界面语言；不写就跟系统'),
    startup: z
      .enum(STARTUP_CANVASES)
      .default('last-canvas')
      .describe('打开时显示：last-canvas 上次的画布，first-canvas 第一张画布'),
  }),
});

function isShortcut(binding: string): boolean {
  try {
    normalizeShortcut(binding);
    return true;
  } catch {
    // 写法不对就是抛错，原因由用这条规则的一方按位置报出来
    return false;
  }
}

const overridesSchema = z
  .record(z.string(), z.array(z.string().refine(isShortcut, '不是能认的快捷键写法')))
  .describe('快捷键的完整 id → 换成哪几个键；空数组是不用；没写就用默认键');

/**
 * 用户改过的快捷键（需求 0050）：文件是 `config/keybindings.json`。按系统各一张覆盖表：改的是手边这块键盘上的键，
 * 换一个系统没有意义。客户端按自己跑在哪个系统上取，表的名字就是 `KeyboardPlatform`。
 */
export const keybindingsConfig = defineConfig({
  category: 'keybindings',
  version: 1,
  schema: z.object({
    overrides: z
      .object({ mac: overridesSchema.default({}), other: overridesSchema.default({}) })
      .default({ mac: {}, other: {} }),
  }),
});

/** 这块键盘现在的设置：哪个系统，和配置里给这个系统改过的键。 */
export function keyboardSettingsOf(
  config: ConfigStore,
  platform: KeyboardPlatform,
): KeyboardSettings {
  return { platform, overrides: config.get(keybindingsConfig).overrides[platform] };
}
