/**
 * 自己配的模型提供方（需求 0066）怎么交给引擎：配置里的（`config/models.json`）加上密钥文件里的，翻成引擎的
 * 自定义提供方（扩展某个 CLI，带环境变量、模型和强度）。密钥文件只在这里读，不经配置服务，不推给客户端。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z, type ModelProvider } from '@openatelier/sdk';

/** 密钥文件相对 `$OPENATELIER_HOME` 的位置。不放在 `config/` 下：用户可能把配置目录放进自己的仓库同步。 */
export const MODEL_SECRETS_FILE = join('secrets', 'model-providers.json');

// 跟内置的提供方重名会盖掉内置的那一个。出处：引擎源码 packages/protocol/src/provider-config.ts 的 BUILTIN_PROVIDER_IDS
const BUILTIN_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'claude',
  'codex',
  'copilot',
  'opencode',
  'pi',
  'omp',
]);

/** 每个提供方的密钥：要额外交给 CLI 的环境变量。 */
export type ModelSecrets = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** 引擎配置里的一个自定义提供方。形状照引擎的 ProviderOverride，只写我们用到的几项；关着的不交给引擎。 */
export interface EngineProviderOverride {
  readonly extends: string;
  readonly label: string;
  readonly description?: string;
  readonly enabled: true;
  readonly env: Readonly<Record<string, string>>;
  readonly models: ModelProvider['models'];
}

/** 翻译要的东西：逐项查过的提供方、密钥、引擎开着哪几个 CLI。 */
export interface CustomProvidersInput {
  readonly providers: Readonly<Record<string, ModelProvider>>;
  readonly secrets: ModelSecrets;
  readonly enabledClis: readonly string[];
}

/** 翻译的结果：交给引擎的，和跳过的那几项、为什么跳过。 */
export interface CustomProviders {
  readonly providers: Readonly<Record<string, EngineProviderOverride>>;
  readonly skipped: readonly { readonly id: string; readonly reason: string }[];
}

function reasonToSkip(id: string, provider: ModelProvider, enabledClis: readonly string[]) {
  if (BUILTIN_PROVIDER_IDS.has(id)) {
    return `${id} 跟内置的提供方重名`;
  }
  if (!enabledClis.includes(provider.cli)) {
    return `扩展的 CLI ${provider.cli} 没开（开着的是 ${enabledClis.join('、')}）`;
  }
  return undefined;
}

/**
 * 翻成引擎的自定义提供方：扩展它的 CLI；环境变量是配置里的加上密钥文件里的，同名的以密钥文件为准。
 * 用户关掉的不交给引擎，也不算跳过。
 */
export function toEngineProviders(input: CustomProvidersInput): CustomProviders {
  const providers: Record<string, EngineProviderOverride> = {};
  const skipped: { id: string; reason: string }[] = [];
  for (const [id, provider] of Object.entries(input.providers)) {
    if (!provider.enabled) {
      continue;
    }
    const reason = reasonToSkip(id, provider, input.enabledClis);
    if (reason !== undefined) {
      skipped.push({ id, reason });
      continue;
    }
    providers[id] = {
      extends: provider.cli,
      label: provider.label,
      ...(provider.description === undefined ? {} : { description: provider.description }),
      enabled: true,
      env: { ...provider.env, ...input.secrets[id] },
      models: provider.models,
    };
  }
  return { providers, skipped };
}

const secretsFileSchema = z.object({
  providers: z.record(z.string(), z.object({ env: z.record(z.string(), z.string()) })),
});

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * 读密钥文件。没有这个文件就是没有密钥；读不懂时也当没有，`problem` 说出原因 —— 原因里不带文件内容，
 * 免得密钥进日志。
 */
export async function readModelSecrets(
  openatelierHome: string,
): Promise<{ readonly secrets: ModelSecrets; readonly problem: string | undefined }> {
  let text: string;
  try {
    text = await readFile(join(openatelierHome, MODEL_SECRETS_FILE), 'utf8');
  } catch (error) {
    if (isMissing(error)) {
      return { secrets: {}, problem: undefined };
    }
    return { secrets: {}, problem: `读不了 ${MODEL_SECRETS_FILE}` };
  }
  let parsed: z.ZodSafeParseResult<z.output<typeof secretsFileSchema>>;
  try {
    parsed = secretsFileSchema.safeParse(JSON.parse(text));
  } catch {
    // JSON 解析的报错会带上文件里的一段文字，所以不往外送它
    return { secrets: {}, problem: `${MODEL_SECRETS_FILE} 不是合法的 JSON` };
  }
  if (!parsed.success) {
    return { secrets: {}, problem: `${MODEL_SECRETS_FILE} 的结构不对` };
  }
  const secrets = Object.fromEntries(
    Object.entries(parsed.data.providers).map(([id, entry]) => [id, entry.env]),
  );
  return { secrets, problem: undefined };
}
