import type { ConfigDefinition, ConfigScope } from '@openatelier/config';
import type { ConfigChange, ConfigProblem, HostId } from '@openatelier/protocol';
import type { z } from 'zod';

/**
 * 读写某种范围的配置（需求 0050、0245）：`Scope` 限定收哪种范围的分类，类型上就编不过混用，运行时再核一次。
 * 插件只能读写自己的分类；核心分类全部能读、只有 system 能写，违反时抛 PERMISSION_DENIED。用配置的声明当键。
 */
export interface ScopedConfigStore<Scope extends ConfigScope = ConfigScope> {
  /** 现在的值，没写的是默认值。 */
  get<Schema extends z.ZodObject>(config: ConfigDefinition<Schema, Scope>): z.output<Schema>;
  /** 配置文件里现在有哪些问题；没有问题是空的。 */
  problems(config: ConfigDefinition<z.ZodObject, Scope>): readonly ConfigProblem[];
  /** 值或者问题变了就调 `listener`；返回取消的函数。 */
  watch(config: ConfigDefinition<z.ZodObject, Scope>, listener: () => void): () => void;
  /**
   * 改几项，要么都写进文件，要么都不写。返回时 `get` 已经是新值。
   * @throws `RemoteError`（Promise 失败）：值不合规则 `INVALID_INPUT`；文件解析不了、来自更新的版本 `CONFLICT`；
   * 客户端没连上那台 host `UNAVAILABLE`；无权写该分类 `PERMISSION_DENIED`
   */
  update(
    config: ConfigDefinition<z.ZodObject, Scope>,
    changes: readonly ConfigChange[],
  ): Promise<void>;
}

/**
 * 页面上的配置 `ctx.config`：直接调的四个方法只收设备范围的分类（存在提供页面的那台主机上，Mac 客户端里就是本机，
 * 连上之前是上次留在本地的值）；主机范围的分类经 `forHost(hostId)` 写明哪台（需求 0245）。
 */
export interface ConfigStore extends ScopedConfigStore<'device'> {
  /**
   * 那台主机的配置，只收主机范围的分类。
   * @throws 还不是这个页面跟着的那台主机时（多主机那一版才连别的主机）
   */
  forHost(hostId: HostId): ScopedConfigStore<'host'>;
}

/** host 上的配置：就是这台主机自己的，两种范围都收、不带 `hostId`。 */
export type HostConfigStore = ScopedConfigStore;

// 这里只声明页面上的 ctx.config。host 上的实现是 HostConfigStore（两种范围都收、没有 forHost），host 侧插件拿到的类型
// 由 K6 的 HostPluginContext 给（config: HostConfigStore），见需求 0245「出入」第 6 条
declare module 'cordis' {
  interface Context {
    config: ConfigStore;
  }
}
