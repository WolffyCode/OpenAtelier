import { readdirSync } from 'node:fs';
import { chmod, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  isPluginId,
  parseSecretRef,
  RemoteError,
  secretNameSchema,
  secretRefOf,
  type PluginId,
  type SecretRef,
} from '@openatelier/protocol';
import type { SecretListing, SecretsApi } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { z } from 'zod';
import { writeFileAtomically } from '../fs/atomic-write.ts';
import { ensurePrivateDirectory } from '../fs/ensure-private-directory.ts';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';
import { secureSecretsDirectory } from '../fs/secure-secrets-directory.ts';

/**
 * 一个插件的密钥文件 `$OPENATELIER_HOME/secrets/plugins/<插件 id>.json`（需求 0238，设计第 5.7 节）：权限 600、目录 700、
 * 不加密。`SecretStore` 由 K14 写在这个文件里。格式号对不上就当没有。
 */
export const SECRET_FILE_FORMAT = 1;

/** 密钥文件的格式：只有这个文件读写它，不导出。 */
const secretFileSchema = z.object({
  format: z.literal(SECRET_FILE_FORMAT),
  secrets: z.record(z.string(), z.object({ value: z.string(), updatedAt: z.string() })),
});

type SecretEntry = z.output<typeof secretFileSchema>['secrets'][string];

/** 建 {@link SecretStore} 要的东西。 */
interface SecretStoreOptions {
  /** 数据目录（`$OPENATELIER_HOME`）。 */
  readonly home: string;
  readonly logger: Pick<Logger, 'warn'>;
}

// 密钥不放 config/ 下：用户可能把配置目录放进自己的仓库同步
const SECRETS_DIRECTORY = 'secrets';
const PLUGIN_SECRETS_DIRECTORY = 'plugins';
const SECRET_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;
// writeFileAtomically 的临时文件是 `<文件>.<uuid>.tmp`
const TEMPORARY_SUFFIX = '.tmp';
const FILE_MISSING = 'ENOENT';

/** @throws 不是合规的插件 id 时 */
function assertPluginId(pluginId: string): void {
  if (!isPluginId(pluginId)) {
    throw new Error(`${pluginId} 不是插件 id`);
  }
}

/**
 * 报错不带传进来的值：插件把名字和值传反了，明文就会跟着错误进日志。
 * @throws 名字不合 `secretNameSchema` 时（`INVALID_INPUT`）
 */
function assertSecretName(name: unknown): asserts name is string {
  if (!secretNameSchema.safeParse(name).success) {
    throw new RemoteError({
      code: 'INVALID_INPUT',
      message: '密钥名字不合规：小写字母或数字开头，只用小写字母、数字和 . _ -，最长 64 个字符',
    });
  }
}

function parsedJsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON 跟格式不对一样算读不出，回 undefined 交给 schema 去拒
    return undefined;
  }
}

/**
 * 插件的密钥保管（需求 0248，设计第 5.7 节）：每个插件一个文件，权限 600、目录 700、不加密、不用钥匙串（没有苹果开发者
 * 身份，每次更新钥匙串都会弹框要密码）。插件经 {@link SecretStore.apiFor} 拿到的 `ctx.secrets` 只碰自己的那个文件，
 * 别的插件的引用换不回明文。同一个插件的读写排成一队，两次 `put` 不会互相盖掉。文件读不出（不是 JSON、格式号或字段
 * 不对）当这个插件没有密钥、记一条警告，下次存的时候整份盖掉，不给坏文件留底：留底就是多一份明文密钥放在别处。
 */
export class SecretStore {
  private readonly home: string;
  private readonly logger: Pick<Logger, 'warn'>;
  private readonly queues = new Map<PluginId, Promise<void>>();

  constructor(options: SecretStoreOptions) {
    this.home = options.home;
    this.logger = options.logger;
  }

  /**
   * host 启动时调（这时没有写在跑）：`secrets/`、`secrets/plugins/` 收成只有自己能进，插件的密钥文件收回 600；上次写到
   * 一半崩了留下的临时文件是明文，删掉。
   * @throws 数据目录不在、没权限时（系统错误原样抛出）
   */
  async start(): Promise<void> {
    await secureSecretsDirectory(this.directory(), (message) => this.logger.warn('%s', message));
    const pluginsDirectory = this.pluginsDirectory();
    await ensurePrivateDirectory(pluginsDirectory);
    await chmod(pluginsDirectory, PRIVATE_DIRECTORY_MODE);
    const entries = await readdir(pluginsDirectory, { withFileTypes: true });
    for (const entry of entries.filter((item) => item.isFile())) {
      const path = join(pluginsDirectory, entry.name);
      if (entry.name.endsWith(TEMPORARY_SUFFIX)) {
        await rm(path, { force: true });
      } else {
        await chmod(path, SECRET_FILE_MODE);
      }
    }
  }

  /**
   * 一个插件后台部分的 `ctx.secrets`：id 由拼 ctx 的那一处给，插件不能自报。
   * @throws 不是合规的插件 id 时
   */
  apiFor(pluginId: PluginId): SecretsApi {
    assertPluginId(pluginId);
    return {
      put: (name, value) => this.put(pluginId, name, value),
      resolve: (ref) => this.resolve(pluginId, ref),
      delete: (name) => this.remove(pluginId, name),
      list: () => this.list(pluginId),
    };
  }

  /**
   * 一个插件的密钥文件在哪（不管在不在），连同写到一半留下的临时文件（也是明文）：插件仓移除、卸载插件时把它们移进
   * 废纸篓（需求 0244 的 `PluginDataLocator`，它是同步的，所以同步列目录；卸载时不管勾没勾都进，需求 0254），由这里说，不在别处拼密钥的路径。
   * @throws 不是合规的插件 id 时；列目录出错（目录不在除外）时
   */
  filesOf(pluginId: PluginId): readonly string[] {
    assertPluginId(pluginId);
    const file = this.fileOf(pluginId);
    // 插件 id 里只有一个点，`<id>.json.` 开头的只可能是这个插件的临时文件
    const temporaryPrefix = `${pluginId}.json.`;
    const temporaries = this.pluginsDirectoryNames()
      .filter((name) => name.startsWith(temporaryPrefix) && name.endsWith(TEMPORARY_SUFFIX))
      .map((name) => join(this.pluginsDirectory(), name));
    return [file, ...temporaries];
  }

  private async put(pluginId: PluginId, name: string, value: string): Promise<SecretRef> {
    assertSecretName(name);
    // 插件是 JS，类型挡不住传进来的不是字符串
    if (typeof value !== 'string') {
      throw new RemoteError({ code: 'INVALID_INPUT', message: '密钥的值要是字符串' });
    }
    return this.serialize(pluginId, async () => {
      const entries = await this.read(pluginId);
      entries.set(name, { value, updatedAt: new Date().toISOString() });
      await this.write(pluginId, entries);
      return secretRefOf(pluginId, name);
    });
  }

  private async resolve(pluginId: PluginId, ref: SecretRef): Promise<string> {
    const parts = typeof ref === 'string' ? parseSecretRef(ref) : undefined;
    if (parts === undefined) {
      throw new RemoteError({
        code: 'INVALID_INPUT',
        message: '不是密钥引用：要写成 secret:<插件 id>/<名字>',
      });
    }
    // 只认自己的：别人的引用不去读那个文件
    if (parts.pluginId !== pluginId) {
      throw new RemoteError({ code: 'PERMISSION_DENIED', message: '这个密钥不是你存的' });
    }
    const entries = await this.serialize(pluginId, () => this.read(pluginId));
    const entry = entries.get(parts.name);
    if (entry === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: '引用里的名字没有存过' });
    }
    return entry.value;
  }

  private async remove(pluginId: PluginId, name: string): Promise<void> {
    assertSecretName(name);
    await this.serialize(pluginId, async () => {
      const entries = await this.read(pluginId);
      if (entries.delete(name)) {
        await this.write(pluginId, entries);
      }
    });
  }

  private async list(pluginId: PluginId): Promise<readonly SecretListing[]> {
    const entries = await this.serialize(pluginId, () => this.read(pluginId));
    return [...entries]
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([name, entry]) => ({
        name,
        ref: secretRefOf(pluginId, name),
        updatedAt: entry.updatedAt,
      }));
  }

  // 同一个插件的读、改、写一个接一个做
  private serialize<Result>(pluginId: PluginId, task: () => Promise<Result>): Promise<Result> {
    const previous = this.queues.get(pluginId) ?? Promise.resolve();
    const next = previous.then(task);
    // 一件出错不卡住后面的：错误照样交给这次的调用方
    this.queues.set(
      pluginId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  // 用 Map 不用对象按名字取：constructor 这类名字合规，可对象上本来就有
  private async read(pluginId: PluginId): Promise<Map<string, SecretEntry>> {
    let text: string;
    try {
      text = await readFile(this.fileOf(pluginId), 'utf8');
    } catch (error) {
      if (systemErrorCodeOf(error) === FILE_MISSING) {
        return new Map();
      }
      throw error;
    }
    const parsed = secretFileSchema.safeParse(parsedJsonOf(text));
    if (!parsed.success) {
      this.logger.warn('插件 %s 的密钥文件读不出，当它没有密钥；下次存的时候整份盖掉', pluginId);
      return new Map();
    }
    return new Map(Object.entries(parsed.data.secrets));
  }

  private async write(
    pluginId: PluginId,
    entries: ReadonlyMap<string, SecretEntry>,
  ): Promise<void> {
    await ensurePrivateDirectory(this.directory());
    await ensurePrivateDirectory(this.pluginsDirectory());
    const file = { format: SECRET_FILE_FORMAT, secrets: Object.fromEntries(entries) };
    await writeFileAtomically(this.fileOf(pluginId), {
      text: `${JSON.stringify(file)}\n`,
      mode: SECRET_FILE_MODE,
      warn: (message) => this.logger.warn('%s', message),
    });
  }

  private directory(): string {
    return join(this.home, SECRETS_DIRECTORY);
  }

  private pluginsDirectory(): string {
    return join(this.directory(), PLUGIN_SECRETS_DIRECTORY);
  }

  private pluginsDirectoryNames(): readonly string[] {
    try {
      return readdirSync(this.pluginsDirectory());
    } catch (error) {
      if (systemErrorCodeOf(error) === FILE_MISSING) {
        return [];
      }
      throw error;
    }
  }

  private fileOf(pluginId: PluginId): string {
    return join(this.pluginsDirectory(), `${pluginId}.json`);
  }
}
