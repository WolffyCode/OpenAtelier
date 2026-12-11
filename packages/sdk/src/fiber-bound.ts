/**
 * 门面上的订阅、状态监听记在调用方的 fiber 上（需求 0252）：第 2 版的 ctx 上没有 `effect`，插件停了它订的要自动退掉。页面、host
 * 两侧的 `ctx.services.use` 都用它，只给壳子用（子路径 `@openatelier/sdk/fiber-bound`，不进主入口）。
 */
import type { Context } from 'cordis';

/** 门面里要跟着调用方 fiber 走的那两样。 */
interface Unsubscribable {
  subscribe(...args: never[]): () => void;
  onStatus(...args: never[]): () => void;
}

/**
 * 同一个门面，`subscribe`、`onStatus` 改成在 `ctx` 的 fiber 上登记：fiber 停了自动退订；回的函数照样能提前退。
 */
export function boundToFiber<Facade extends Unsubscribable>(ctx: Context, facade: Facade): Facade {
  const bind =
    <Args extends never[]>(label: string, start: (...args: Args) => () => void) =>
    (...args: Args): (() => void) => {
      const dispose = ctx.effect(() => start(...args), label);
      return () => {
        // fiber 先停了（插件停用、卸载时它订的已经跟着退了）再来退订，cordis 回的是 undefined 而不是 Promise
        const disposing: Promise<void> | undefined = dispose();
        disposing?.catch((error: unknown) => ctx.logger('services').error(error));
      };
    };
  return {
    ...facade,
    subscribe: bind('services.subscribe', facade.subscribe.bind(facade)),
    onStatus: bind('services.onStatus', facade.onStatus.bind(facade)),
  };
}
