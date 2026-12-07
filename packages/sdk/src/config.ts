import type { ConfigDefinition } from '@openatelier/config';
import type { ConfigChange, ConfigProblem } from '@openatelier/protocol';
import type { z } from 'zod';

/**
 * 插件只能读写自己的分类；核心分类全部能读、只有 system 能写，违反时抛 PERMISSION_DENIED。
 * 配置 `ctx.config`（需求 0050）：host 和客户端是同一个接口。host 上的读写 `$OPENATELIER_HOME/config/` 里的文件；
 * 客户端的跟着本机 host，连上之前是上次留在本地的值。用配置的声明当键，比如 `ctx.config.get(generalConfig)`。
 */
export interface ConfigStore {
  /** 现在的值，没写的是默认值。 */
  get<Schema extends z.ZodObject>(config: ConfigDefinition<Schema>): z.output<Schema>;
  /** 配置文件里现在有哪些问题；没有问题是空的。 */
  problems(config: ConfigDefinition): readonly ConfigProblem[];
  /** 值或者问题变了就调 `listener`；返回取消的函数。 */
  watch(config: ConfigDefinition, listener: () => void): () => void;
  /**
   * 改几项，要么都写进文件，要么都不写。返回时 `get` 已经是新值。
   * @throws `RemoteError`（Promise 失败）：值不合规则 `INVALID_INPUT`；文件解析不了、来自更新的版本 `CONFLICT`；
   * 客户端没连上本机 host `UNAVAILABLE`；无权写该分类 `PERMISSION_DENIED`
   */
  update(config: ConfigDefinition, changes: readonly ConfigChange[]): Promise<void>;
}

declare module 'cordis' {
  interface Context {
    config: ConfigStore;
  }
}
