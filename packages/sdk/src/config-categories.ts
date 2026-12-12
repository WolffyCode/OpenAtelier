import { defineConfig } from '@openatelier/config';
import { z } from 'zod';
import { DARK_THEME_ID, FONT_SIZE_LIMITS, MAX_FONT_NAME_LENGTH } from './appearance.ts';
import { LOCALES } from '@openatelier/protocol';
import type { ConfigStore } from './config.ts';
import { normalizeShortcut, type KeyboardPlatform, type KeyboardSettings } from './shortcut.ts';

/** 打开应用时显示哪张画布：上次看的那张，或者画布列表里的第一张。 */
export const STARTUP_CANVASES = ['last-canvas', 'first-canvas'] as const;

/** 打开应用时显示哪张画布，见 {@link STARTUP_CANVASES}。 */
export type StartupCanvas = (typeof STARTUP_CANVASES)[number];

/** 「通用」的配置（需求 0050）：文件是 `config/general.json`。 */
export const generalConfig = defineConfig({
  category: 'general',
  scope: 'device',
  version: 1,
  schema: z.object({
    language: z.enum(LOCALES).optional().describe('界面语言；不写就跟系统'),
    startup: z
      .enum(STARTUP_CANVASES)
      .default('last-canvas')
      .describe('打开时显示：last-canvas 上次的画布，first-canvas 第一张画布'),
  }),
});

function fontSizeSchema(limits: (typeof FONT_SIZE_LIMITS)[keyof typeof FONT_SIZE_LIMITS]) {
  return z.number().int().min(limits.min).max(limits.max).default(limits.fallback);
}

/**
 * 外观（需求 0103）：文件是 `config/appearance.json`。写错的项只这一项不算、用默认，不悄悄夹到范围里。
 * 字体留空是默认的字体栈；填了的后面自动接上默认栈。
 */
export const appearanceConfig = defineConfig({
  category: 'appearance',
  scope: 'device',
  version: 1,
  schema: z.object({
    theme: z
      .string()
      .min(1)
      .default(DARK_THEME_ID)
      .describe('主题的 id；system 是跟随系统：系统浅色用浅色，深色用深色'),
    uiFont: z
      .string()
      .max(MAX_FONT_NAME_LENGTH)
      .default('')
      .describe('界面字体，几个用逗号隔开；空是系统字体'),
    uiFontSize: fontSizeSchema(FONT_SIZE_LIMITS.ui).describe(
      '界面字号：导航、列表、按钮和标签，小字和标题按比例跟着变',
    ),
    contentFontSize: fontSizeSchema(FONT_SIZE_LIMITS.content).describe(
      '内容字号：对话正文和渲染后的 Markdown',
    ),
    codeFont: z
      .string()
      .max(MAX_FONT_NAME_LENGTH)
      .default('')
      .describe('代码字体，几个用逗号隔开；空是 Mac 上 Monaco、别的系统用系统等宽字体'),
    codeFontSize: fontSizeSchema(FONT_SIZE_LIMITS.code).describe(
      '代码字号：代码块、diff 和终端输出',
    ),
  }),
});

/** 外观配置的值，见 {@link appearanceConfig}。 */
export type AppearanceValues = z.output<typeof appearanceConfig.schema>;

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
  scope: 'device',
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
