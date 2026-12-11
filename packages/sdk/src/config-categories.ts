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

/** 一个模型的一档强度。照内部引擎的自定义提供方。 */
const thinkingOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  isDefault: z.boolean().optional(),
});

/** 模型提供方里的一个模型，和它能用的强度。照内部引擎的自定义提供方。 */
const providerModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  thinkingOptions: z.array(thinkingOptionSchema).optional(),
});

/** 模型提供方的 id：照内部引擎的规矩，小写字母、数字、短横线，字母开头。 */
const MODEL_PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * 自己配的一个模型提供方：扩展某个 CLI，换掉它的地址这类环境变量。密钥不写在这里（另有一个只有 host 读的文件），
 * 所以 `env` 里只放不怕给人看见的。
 */
const modelProviderSchema = z.object({
  /** 扩展哪个 CLI，比如 `claude`、`codex`。 */
  cli: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  enabled: z.boolean().default(true),
  env: z.record(z.string(), z.string()).default({}),
  models: z.array(providerModelSchema).default([]),
});

/** 自己配的一个模型提供方，见 {@link modelProviderSchema}。 */
export type ModelProvider = z.output<typeof modelProviderSchema>;

/**
 * 模型提供方（需求 0066）：文件是 `config/models.json`。每一项单独校验（{@link modelProvidersOf}），
 * 写错一项只跳过那一项，所以这里的值先不细查。
 */
export const modelsConfig = defineConfig({
  category: 'models',
  scope: 'host',
  version: 1,
  schema: z.object({
    providers: z
      .record(z.string(), z.unknown())
      .default({})
      .describe(
        '自己配的模型提供方：id → 扩展哪个 CLI、名字、说明、启用没有、环境变量、模型和强度',
      ),
  }),
});

/** 逐项查过的模型提供方，和跳过的那几项、为什么跳过。 */
export interface ModelProviders {
  readonly providers: Readonly<Record<string, ModelProvider>>;
  readonly skipped: readonly { readonly id: string; readonly reason: string }[];
}

/** 把 `models` 配置里的提供方逐项查一遍：合规矩的留下，写错的跳过并说出原因。 */
export function modelProvidersOf(config: z.output<typeof modelsConfig.schema>): ModelProviders {
  const providers: Record<string, ModelProvider> = {};
  const skipped: { id: string; reason: string }[] = [];
  for (const [id, value] of Object.entries(config.providers)) {
    if (!MODEL_PROVIDER_ID_PATTERN.test(id)) {
      skipped.push({ id, reason: 'id 要写成小写字母、数字和短横线，字母开头' });
      continue;
    }
    const parsed = modelProviderSchema.safeParse(value);
    if (parsed.success) {
      providers[id] = parsed.data;
    } else {
      skipped.push({ id, reason: z.prettifyError(parsed.error) });
    }
  }
  return { providers, skipped };
}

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

/** 一个插件的设置：现在只有启用不启用；以后加这个插件自己的更新通道。 */
const pluginSettingsSchema = z.object({
  enabled: z.boolean().optional().describe('false 是停用；不写是启用。系统插件写了停用也不生效'),
});

/**
 * 插件的启用和停用（需求 0107）：文件是 `config/plugins.json`，主人手改、在设置里点开关都写这里；装了哪些、从哪来是
 * 软件自己记的安装事实，不在这里。顶层以后会加总的更新通道、商店地址。
 */
export const pluginsConfig = defineConfig({
  category: 'plugins',
  scope: 'host',
  version: 1,
  schema: z.object({
    plugins: z
      .record(z.string(), pluginSettingsSchema)
      .default({})
      .describe('按插件 id 写每个插件的设置，比如 { "alice.req-board": { "enabled": false } }'),
  }),
});

/** 这个插件在配置里是不是写了停用。 */
export function isPluginDisabledIn(
  values: z.output<typeof pluginsConfig.schema>,
  id: string,
): boolean {
  return values.plugins[id]?.enabled === false;
}
